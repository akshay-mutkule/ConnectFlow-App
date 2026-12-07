import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';

export const LoginPage: React.FC = () => {
  const { signIn, authError } = useAuth();
  const [submitting, setSubmitting] = useState(false);

  const handleSignIn = async () => {
    setSubmitting(true);
    try {
      await signIn();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-6"
      style={{
        backgroundColor: '#f4f7fb',
        backgroundImage:
          'radial-gradient(at 12% 18%, rgba(16, 185, 129, 0.16) 0px, transparent 48%), radial-gradient(at 88% 14%, rgba(14, 165, 233, 0.18) 0px, transparent 46%), radial-gradient(at 82% 86%, rgba(244, 63, 94, 0.14) 0px, transparent 48%), radial-gradient(at 18% 85%, rgba(245, 158, 11, 0.16) 0px, transparent 46%)',
      }}
    >
      <div className="w-full max-w-sm bg-white border border-slate-200/90 rounded-xl shadow-sm overflow-hidden">
        <div className="h-1 w-full cf-spectrum-bar" />
        <div className="p-8 space-y-6">
          <div className="space-y-3">
            <BrandLogo size="md" />
            <div className="pt-1">
              <h1 className="font-display text-lg font-semibold text-slate-900">
                Sign in to ConnectFlow
              </h1>
              <p className="text-xs text-slate-600 mt-1">
                <span className="font-medium text-emerald-700">WhatsApp Business</span>
                {' · '}
                <span className="font-medium text-blue-600">Email Marketing</span>
                {' · '}
                <span className="font-medium text-amber-700">Audience CRM</span>
              </p>
            </div>
          </div>

          {authError && (
            <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={handleSignIn}
            disabled={submitting}
            className="gsi-material-button w-full"
          >
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
              </div>
              <span>{submitting ? 'Signing in...' : 'Sign in with Google'}</span>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
