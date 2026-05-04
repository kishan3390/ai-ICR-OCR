import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import AppLayout from "@/components/layout/AppLayout";
import Login from "@/pages/Login";
import HubDashboardView from "@/components/views/HubDashboardView";
import CrmBookingsView from "@/components/views/CrmBookingsView";
import ValidationHubQueue from "@/components/views/ValidationHubQueue";
import ExceptionsHubView from "@/components/views/ExceptionsHubView";
import DocIntelligenceView from "@/components/views/DocIntelligenceView";
import BookingDetailPage from "@/pages/BookingDetailPage";
import BookingSfdcDetailPage from "@/pages/BookingSfdcDetailPage";

const queryClient = new QueryClient();

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground text-sm">
        Loading…
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              element={
                <RequireAuth>
                  <AppLayout />
                </RequireAuth>
              }
            >
              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route path="/dashboard" element={<HubDashboardView />} />
              <Route path="/crm" element={<CrmBookingsView />} />
              <Route path="/queue" element={<ValidationHubQueue />} />
              <Route path="/exceptions" element={<ExceptionsHubView />} />
              <Route path="/doc-intelligence" element={<DocIntelligenceView />} />
              <Route path="/bookings/:id" element={<BookingDetailPage />} />
              <Route path="/bookings/:id/sfdc" element={<BookingSfdcDetailPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
