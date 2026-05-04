import { Outlet, useLocation, useNavigate } from "react-router-dom";
import AppSidebar from "@/components/layout/AppSidebar";
import TopBar from "@/components/layout/TopBar";
import { useAuth } from "@/context/AuthContext";

const titles: Record<string, { title: string; subtitle: string }> = {
  "/dashboard": { title: "Dashboard", subtitle: "Live overview of all bookings" },
  "/crm": { title: "SFDC", subtitle: "Create and browse bookings" },
  "/queue": { title: "Validation queue", subtitle: "Review and resolve flagged bookings" },
  "/exceptions": { title: "Exceptions", subtitle: "Manage and resolve open exceptions" },
  "/doc-intelligence": {
    title: "Bookings",
    subtitle: "Upload documents to create and process bookings",
  },
};

function matchTitle(path: string) {
  if (path.startsWith("/bookings/")) {
    return { title: "Booking detail", subtitle: "Pipeline steps & documents" };
  }
  return titles[path] ?? { title: "Briskcovey Lifespace", subtitle: "SFDC Intake & Validation" };
}

export default function AppLayout() {
  const loc = useLocation();
  const nav = useNavigate();
  const { logout, user } = useAuth();
  const meta = matchTitle(loc.pathname);

  const active = loc.pathname.startsWith("/bookings/")
    ? "queue"
    : loc.pathname === "/dashboard"
      ? "dashboard"
      : loc.pathname === "/doc-intelligence"
        ? "doc-intelligence"
        : loc.pathname.slice(1).split("/")[0] ?? "dashboard";

  return (
    <div className="flex h-screen overflow-hidden">
      <AppSidebar
        activeView={active}
        onViewChange={(id) => {
          const map: Record<string, string> = {
            dashboard: "/dashboard",
            crm: "/crm",
            queue: "/queue",
            exceptions: "/exceptions",
            "doc-intelligence": "/doc-intelligence",
          };
          nav(map[id] ?? "/dashboard");
        }}
        onLogout={logout}
        userLabel={user?.email ?? ""}
        userRole={user?.role ?? ""}
      />
      <div className="flex-1 flex flex-col overflow-hidden">
        <TopBar title={meta.title} subtitle={meta.subtitle} />
        <main className="flex-1 overflow-y-auto p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
