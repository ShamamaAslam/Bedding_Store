import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAdminAuth } from '../context/AdminAuthContext';

const AdminRoute = ({ children }) => {
  const { admin, verifying } = useAdminAuth();

  if (verifying) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0e1718', color: '#e5efe9', fontWeight: 600 }}>
        Verifying admin session...
      </div>
    );
  }

  if (!admin || admin.role !== 'admin' || !admin.token) {
    return <Navigate to="/admin/login" replace />;
  }

  return children;
};

export default AdminRoute;
