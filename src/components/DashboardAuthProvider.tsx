"use client";

import { createContext, useContext } from "react";

export interface DashboardUser {
  id: string;
  name: string;
  email: string;
  role: string;
  doctorId?: string | null;
}

const DashboardAuthContext = createContext<DashboardUser | null>(null);

export function DashboardAuthProvider({
  user,
  children,
}: {
  user: DashboardUser;
  children: React.ReactNode;
}) {
  return (
    <DashboardAuthContext.Provider value={user}>
      {children}
    </DashboardAuthContext.Provider>
  );
}

export function useDashboardUser(): DashboardUser {
  const user = useContext(DashboardAuthContext);
  if (!user) {
    throw new Error("useDashboardUser must be used within DashboardAuthProvider");
  }
  return user;
}
