"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

interface Props {
  clientName: string;
  clientEmail: string;
  pathBadge?: string | null;
  children: React.ReactNode;
  onSignOut: () => void;
}

interface NavLink {
  href: string;
  label: string;
  icon: React.ReactNode;
  anchor?: string;
}

const NAV_ITEMS: { section: string; links: NavLink[] }[] = [
  {
    section: "Overview",
    links: [
      {
        href: "/portal",
        label: "Dashboard",
        icon: (
          <svg viewBox="0 0 16 16" className="w-[14px] h-[14px] stroke-current fill-none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="2" width="5" height="5" /><rect x="9" y="2" width="5" height="5" />
            <rect x="2" y="9" width="5" height="5" /><rect x="9" y="9" width="5" height="5" />
          </svg>
        ),
      },
    ],
  },
  {
    section: "Reports",
    links: [
      {
        href: "/portal",
        label: "All Reports",
        icon: (
          <svg viewBox="0 0 16 16" className="w-[14px] h-[14px] stroke-current fill-none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 2h7l3 3v9H3z" /><path d="M10 2v3h3" /><line x1="5" y1="7" x2="11" y2="7" /><line x1="5" y1="10" x2="9" y2="10" />
          </svg>
        ),
        anchor: "reports",
      },
    ],
  },
  {
    section: "Documents",
    links: [
      {
        href: "/portal",
        label: "Upload Files",
        icon: (
          <svg viewBox="0 0 16 16" className="w-[14px] h-[14px] stroke-current fill-none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 12v1a2 2 0 002 2h4a2 2 0 002-2v-1" /><path d="M8 1v9" /><path d="M5 4l3-3 3 3" />
          </svg>
        ),
        anchor: "documents",
      },
    ],
  },
  {
    section: "Library",
    links: [
      {
        href: "/portal/resources",
        label: "Books & Resources",
        icon: (
          <svg viewBox="0 0 16 16" className="w-[14px] h-[14px] stroke-current fill-none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 3a1 1 0 011-1h4a2 2 0 012 2v9a2 2 0 00-2-2H2zM14 3a1 1 0 00-1-1H9a2 2 0 00-2 2v9a2 2 0 012-2h5z" />
          </svg>
        ),
      },
    ],
  },
];

export function PortalLayout({ clientName, clientEmail, pathBadge, children, onSignOut }: Props) {
  const pathname = usePathname();
  const firstName = (clientName || clientEmail || "").split(" ")[0] || "Client";

  return (
    <div className="min-h-screen bg-[#0a0a0a]" style={{ fontFamily: "'Syne', sans-serif" }}>
      {/* Noise texture */}
      <div
        className="fixed inset-0 z-0 pointer-events-none"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.038'/%3E%3C/svg%3E")`,
          backgroundSize: "180px 180px",
        }}
      />
      {/* Glow */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <div
          className="absolute"
          style={{
            width: "900px", height: "700px", top: "-280px", left: "60%",
            transform: "translateX(-50%)",
            background: "radial-gradient(ellipse at center, rgba(255,255,255,0.07) 0%, rgba(255,255,255,0.02) 38%, transparent 68%)",
            filter: "blur(35px)",
            animation: "breathe 14s ease-in-out infinite alternate",
          }}
        />
      </div>

      {/* Sidebar */}
      <aside
        id="portal-sidebar"
        className="fixed top-0 left-0 bottom-0 z-10 flex flex-col"
        style={{
          width: "260px",
          background: "rgba(10,10,10,0.85)",
          backdropFilter: "blur(24px)",
          borderRight: "1px solid rgba(255,255,255,0.08)",
          padding: "22px 0",
        }}
      >
        {/* Brand */}
        <div style={{ padding: "0 22px 24px", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
          <div className="flex items-center gap-3">
            <div
              className="flex items-center justify-center flex-shrink-0"
              style={{
                width: "40px", height: "40px", borderRadius: "50%",
                border: "1px solid rgba(255,255,255,0.08)",
                background: "rgba(255,255,255,0.03)",
              }}
            >
              <span style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "18px", color: "#c8f135", letterSpacing: "1px" }}>E</span>
            </div>
            <div>
              <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "18px", letterSpacing: "0.26em", color: "#f5f2eb", lineHeight: 1 }}>
                Equil<span style={{ color: "#c8f135" }}>a</span>nce
              </div>
              <div style={{ fontFamily: "'DM Mono', monospace", fontSize: "7px", letterSpacing: "0.28em", color: "rgba(245,242,235,0.12)", textTransform: "uppercase", marginTop: "4px" }}>
                EQL · Client Portal
              </div>
            </div>
          </div>
        </div>

        {/* Client info */}
        <div style={{ padding: "18px 22px", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
          <div style={{ fontFamily: "'DM Mono', monospace", fontSize: "7px", letterSpacing: "0.26em", color: "#c8f135", textTransform: "uppercase", opacity: 0.6, marginBottom: "6px" }}>
            Client File
          </div>
          <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "20px", letterSpacing: "0.08em", color: "#f5f2eb", lineHeight: 1.1, marginBottom: "4px" }}>
            {clientName || clientEmail}
          </div>
          <div style={{ fontFamily: "'DM Mono', monospace", fontSize: "8px", letterSpacing: "0.12em", color: "rgba(245,242,235,0.28)", textTransform: "uppercase" }}>
            {clientEmail}
          </div>
          {pathBadge && (
            <div
              style={{
                display: "inline-block", marginTop: "10px", padding: "4px 8px",
                border: "1px solid rgba(232,64,64,0.3)", borderRadius: "4px",
                fontFamily: "'DM Mono', monospace", fontSize: "7px", letterSpacing: "0.22em",
                color: "#e84040", textTransform: "uppercase",
              }}
            >
              ● {pathBadge}
            </div>
          )}
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto" style={{ padding: "18px 12px" }}>
          {NAV_ITEMS.map(({ section, links }) => (
            <div key={section}>
              <div
                style={{
                  fontFamily: "'DM Mono', monospace", fontSize: "7px", letterSpacing: "0.28em",
                  color: "rgba(245,242,235,0.12)", textTransform: "uppercase",
                  padding: "8px 10px", marginTop: "10px",
                }}
              >
                {section}
              </div>
              {links.map(({ href, label, icon, anchor }) => {
                const isActive = pathname === href && !anchor;
                return (
                  <a
                    key={label}
                    href={anchor ? `#${anchor}` : href}
                    className="flex items-center gap-[11px] rounded-[7px] no-underline transition-all"
                    style={{
                      padding: "10px 10px",
                      fontFamily: "'Syne', sans-serif", fontSize: "12px", fontWeight: 600,
                      color: isActive ? "#c8f135" : "rgba(245,242,235,0.55)",
                      background: isActive ? "rgba(200,241,53,0.05)" : "transparent",
                      position: "relative",
                      cursor: "pointer",
                    }}
                    onClick={(e) => {
                      if (anchor) {
                        e.preventDefault();
                        document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth" });
                      }
                    }}
                  >
                    {isActive && (
                      <div
                        style={{
                          position: "absolute", left: 0, top: "6px", bottom: "6px",
                          width: "2px", background: "#c8f135", borderRadius: "2px",
                        }}
                      />
                    )}
                    {icon}
                    {label}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div
          style={{
            padding: "14px 22px", borderTop: "1px solid rgba(255,255,255,0.05)",
            fontFamily: "'DM Mono', monospace", fontSize: "8px", letterSpacing: "0.14em",
            color: "rgba(245,242,235,0.12)", textTransform: "uppercase", lineHeight: 1.8,
          }}
        >
          <div>Funding isn&apos;t luck.</div>
          <div>It&apos;s engineering.</div>
          <button
            onClick={onSignOut}
            className="mt-3 block"
            style={{
              fontFamily: "'DM Mono', monospace", fontSize: "8px", letterSpacing: "0.14em",
              color: "rgba(245,242,235,0.2)", textTransform: "uppercase",
              background: "none", border: "none", cursor: "pointer", padding: 0,
            }}
          >
            Sign out →
          </button>
        </div>
      </aside>

      {/* Mobile topbar */}
      <div
        className="fixed top-0 left-0 right-0 z-20 flex items-center justify-between md:hidden"
        style={{
          height: "56px", padding: "0 16px",
          background: "rgba(10,10,10,0.9)", backdropFilter: "blur(20px)",
          borderBottom: "1px solid rgba(255,255,255,0.05)",
        }}
      >
        <button
          onClick={() => document.getElementById("portal-sidebar")?.classList.toggle("sidebar-open")}
          style={{ background: "none", border: "none", cursor: "pointer", padding: "8px" }}
        >
          <svg viewBox="0 0 16 16" className="w-5 h-5 stroke-current fill-none text-[rgba(245,242,235,0.55)]" strokeWidth="1.5" strokeLinecap="round">
            <line x1="2" y1="4" x2="14" y2="4" /><line x1="2" y1="8" x2="14" y2="8" /><line x1="2" y1="12" x2="14" y2="12" />
          </svg>
        </button>
        <span style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "18px", letterSpacing: "0.22em", color: "#f5f2eb" }}>
          Equil<span style={{ color: "#c8f135" }}>a</span>nce
        </span>
        <div style={{ width: "40px" }} />
      </div>

      {/* Main content */}
      <div
        className="relative z-1"
        style={{ marginLeft: "260px", minHeight: "100vh" }}
      >
        {/* Topbar */}
        <div
          className="sticky top-0 z-5 flex items-center gap-4"
          style={{
            height: "64px", padding: "0 32px",
            background: "rgba(10,10,10,0.85)", backdropFilter: "blur(24px)",
            borderBottom: "1px solid rgba(255,255,255,0.08)",
          }}
        >
          <div style={{ fontFamily: "'DM Mono', monospace", fontSize: "9px", letterSpacing: "0.2em", color: "rgba(245,242,235,0.12)", textTransform: "uppercase" }}>
            Portal / <span style={{ color: "#c8f135", opacity: 0.8 }}>{firstName}</span>
          </div>
          <div className="flex-1" />
          <div className="flex gap-6" style={{ fontFamily: "'DM Mono', monospace", fontSize: "8px", letterSpacing: "0.16em", color: "rgba(245,242,235,0.12)", textTransform: "uppercase" }}>
            <span>
              <span style={{ display: "inline-block", width: "6px", height: "6px", background: "#4ade80", borderRadius: "50%", boxShadow: "0 0 10px rgba(74,222,128,0.5)", marginRight: "6px", verticalAlign: "middle" }} />
              Live
            </span>
            <span>Model <b style={{ color: "rgba(245,242,235,0.55)", fontWeight: 400 }}>FICO 8</b></span>
          </div>
        </div>

        {/* Page content */}
        <div style={{ padding: "0 32px 80px" }}>
          {children}
        </div>
      </div>

      <style>{`
        @keyframes breathe { 0% { opacity: 0.6; } 100% { opacity: 1; } }
        @media (max-width: 768px) {
          #portal-sidebar { transform: translateX(-100%); transition: transform 0.3s; }
          #portal-sidebar.sidebar-open { transform: translateX(0); }
          .relative.z-1 { margin-left: 0 !important; padding-top: 56px; }
        }
      `}</style>
    </div>
  );
}
