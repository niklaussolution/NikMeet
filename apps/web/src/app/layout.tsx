import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Niklaus Meet',
  description: 'Video meetings and classes for Niklaus Solution',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
