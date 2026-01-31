import React from 'react';

export default function App() {
  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: '#0f172a',
      color: '#e5e7eb',
      fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Noto Sans, Helvetica Neue, Arial, "Apple Color Emoji", "Segoe UI Emoji"'
    }}>
      <div style={{
        background: '#111827',
        border: '1px solid #1f2937',
        borderRadius: 12,
        padding: 24,
        boxShadow: '0 10px 30px rgba(0,0,0,0.4)'
      }}>
        <h1 style={{ margin: 0, marginBottom: 8 }}>Smart Ration Distribution</h1>
        <p style={{ margin: 0, color: '#9ca3af' }}>
          Minimal client restored. Backend API should be running on port 5000.
        </p>
      </div>
    </div>
  );
}

