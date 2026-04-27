import { NextRequest, NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { auth } from "@/lib/auth";
import {
  getLeadByEmail,
  getBookBySlug,
  getPurchasesByLead,
} from "@/lib/airtable";

const r2 = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});

const URL_TTL_SECONDS = 60 * 60; // 1 hour

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ slug: string }> }
) {
  const session = await auth();
  if (!session?.user?.email) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const { slug } = await ctx.params;

  const [lead, book] = await Promise.all([
    getLeadByEmail(session.user.email),
    getBookBySlug(slug),
  ]);

  if (!book)        return new NextResponse("Book not found", { status: 404 });
  if (!book.r2Key)  return new NextResponse("Book has no file configured", { status: 500 });
  if (!lead)        return new NextResponse("No purchase on file", { status: 403 });

  const purchases = await getPurchasesByLead(lead.id);
  const owns = purchases.some((p) => p.bookIds.includes(book.id));
  if (!owns) return new NextResponse("No purchase on file", { status: 403 });

  const url = await getSignedUrl(
    r2,
    new GetObjectCommand({
      Bucket: process.env.R2_BUCKET!,
      Key: book.r2Key,
      ResponseContentDisposition: `attachment; filename="${book.slug}.pdf"`,
    }),
    { expiresIn: URL_TTL_SECONDS }
  );

  return NextResponse.json({ url, expiresIn: URL_TTL_SECONDS });
}
