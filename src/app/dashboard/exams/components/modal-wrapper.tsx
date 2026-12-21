'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export default function ModalWrapper({
  onClose,
  children,
  maxWidth = '540px',
  fullScreen = false,
}: {
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
  fullScreen?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  if (!mounted) return null;

  return createPortal(
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 99999,
        overflowY: 'auto',
        overflowX: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
      className="no-print"
    >
      {/* Backdrop */}
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          background: 'rgba(0,0,0,0.6)',
          backdropFilter: 'blur(2px)',
        }}
        onClick={onClose}
      />

      {/* Container Wrapper */}
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          justifyContent: 'center',
          alignItems: fullScreen ? 'stretch' : 'flex-start',
          minHeight: '100%',
          padding: fullScreen ? '0' : '20px 16px 40px 16px',
          pointerEvents: 'none',
        }}
      >
        {/* Modal Card */}
        <div
          style={{
            position: 'relative',
            background: 'white',
            pointerEvents: 'auto',
            width: fullScreen ? '100%' : '90%',
            maxWidth: fullScreen ? '100%' : maxWidth || '60%',
            minHeight: fullScreen ? '100vh' : 'auto',
            borderRadius: fullScreen ? '0' : '16px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}
