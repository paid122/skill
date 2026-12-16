import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = { title: 'AXON Terminal', description: 'AXON: crypto market intelligence and quantitative trading terminal.' };
export const viewport: Viewport = { themeColor: '#0A0D12' };

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <body>{children}</body>
        </html>
    );
}
