import { useState } from "react";
import {
  LayoutDashboard,
  FolderSearch,
  AlertTriangle,
  Building2,
  ChevronLeft,
  ChevronRight,
  LogOut,
  User,
  Users,
  Brain,
} from "lucide-react";

interface NavItem {
  id: string;
  label: string;
  icon: React.ElementType;
}

const navItems: NavItem[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "doc-intelligence", label: "Bookings", icon: Brain },
  { id: "queue", label: "Validation queue", icon: FolderSearch },
  { id: "exceptions", label: "Exceptions", icon: AlertTriangle },
];

const bottomNavItems: NavItem[] = [
  { id: "crm", label: "SFDC", icon: Users },
];

interface AppSidebarProps {
  activeView: string;
  onViewChange: (view: string) => void;
  onLogout: () => void;
  userLabel: string;
  userRole: string;
}

export default function AppSidebar({
  activeView,
  onViewChange,
  onLogout,
  userLabel,
  userRole,
}: AppSidebarProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      className={`flex flex-col bg-sidebar border-r border-sidebar-border transition-all duration-300 ${
        collapsed ? "w-[68px]" : "w-[260px]"
      }`}
    >
      <div className="flex items-center gap-3 px-4 h-16 border-b border-sidebar-border">
        <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-sidebar-primary/20">
          <Building2 className="w-5 h-5 text-sidebar-primary" />
        </div>
        {!collapsed && (
          <div className="animate-fade-in flex flex-col justify-center leading-tight min-w-0 max-w-[170px]">
            <span className="text-sm font-bold tracking-tight text-sidebar-primary truncate">Briskcovey</span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/85 truncate">
              Lifespace
            </span>
          </div>
        )}
      </div>

      <nav className="flex-1 py-3 px-2 space-y-0.5 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onViewChange(item.id)}
              className={`nav-item w-full ${isActive ? "nav-item-active" : "nav-item-inactive"}`}
              title={collapsed ? item.label : undefined}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" />
              {!collapsed && <span className="flex-1 text-left">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="px-2 pb-1">
        {bottomNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onViewChange(item.id)}
              className={`nav-item w-full ${isActive ? "nav-item-active" : "nav-item-inactive"}`}
              title={collapsed ? item.label : undefined}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" />
              {!collapsed && <span className="flex-1 text-left">{item.label}</span>}
            </button>
          );
        })}
      </div>

      <div className="border-t border-sidebar-border p-2 space-y-1">
        {!collapsed && (
          <div className="flex items-center gap-3 px-3 py-2 animate-fade-in">
            <div className="w-8 h-8 rounded-full bg-sidebar-accent flex items-center justify-center">
              <User className="w-4 h-4 text-sidebar-accent-foreground" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium text-sidebar-foreground truncate">{userLabel}</div>
              <div className="text-[10px] text-sidebar-foreground/50 uppercase">{userRole}</div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="p-1 rounded hover:bg-sidebar-accent/30"
              title="Sign out"
            >
              <LogOut className="w-4 h-4 text-sidebar-foreground/60" />
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          className="nav-item nav-item-inactive w-full justify-center"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          {!collapsed && <span className="flex-1 text-left">Collapse</span>}
        </button>
      </div>
    </aside>
  );
}
