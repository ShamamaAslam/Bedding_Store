import React, { createContext, useContext, useEffect, useState } from 'react';
import { ADMIN_SESSION_KEY, getAdminMe } from '../services/adminApi';

const AdminAuthContext = createContext();

export const AdminAuthProvider = ({ children }) => {
  const [admin, setAdmin] = useState(() => {
    try {
      const stored = sessionStorage.getItem(ADMIN_SESSION_KEY);
      return stored ? JSON.parse(stored) : null;
    } catch {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
      return null;
    }
  });
  const [verifying, setVerifying] = useState(() => Boolean(sessionStorage.getItem(ADMIN_SESSION_KEY)));

  useEffect(() => {
    let active = true;
    const verifySession = async () => {
      if (!admin?.token) {
        if (active) setVerifying(false);
        return;
      }

      try {
        const res = await getAdminMe();
        if (active && res.data?.success && res.data?.admin) {
          const updated = { ...admin, ...res.data.admin };
          sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(updated));
          setAdmin(updated);
        }
      } catch {
        if (active) {
          sessionStorage.removeItem(ADMIN_SESSION_KEY);
          setAdmin(null);
        }
      } finally {
        if (active) setVerifying(false);
      }
    };

    verifySession();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loginAdmin = (adminData) => {
    sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(adminData));
    setAdmin(adminData);
    setVerifying(false);
  };

  const updateAdminToken = (token) => {
    if (!admin) return;
    const next = { ...admin, token };
    sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(next));
    setAdmin(next);
  };

  const logoutAdmin = () => {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    setAdmin(null);
  };

  return (
    <AdminAuthContext.Provider
      value={{
        admin,
        verifying,
        loginAdmin,
        logoutAdmin,
        updateAdminToken,
        isAdminAuthenticated: Boolean(admin?.token)
      }}
    >
      {children}
    </AdminAuthContext.Provider>
  );
};

export const useAdminAuth = () => useContext(AdminAuthContext);
