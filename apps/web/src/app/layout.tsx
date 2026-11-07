import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Self-hosted (fonts/, SIL Open Font License): no build-time download, and no request to Google from visitors' browsers.
const fraunces = localFont({ src: "./fonts/fraunces-latin.woff2", variable: "--font-fraunces", weight: "100 900", display: "swap" });
const inter = localFont({ src: "./fonts/inter-latin.woff2", variable: "--font-inter", weight: "100 900", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Kestrel — job applications, filled and tracked for you", template: "%s · Kestrel" },
  description: "Finds roles straight from employer job boards, fills the application for you, and shows exactly what it entered.",
};

/**
 * Kestrel has no service worker. In development, localhost:3000 is shared with whatever else ran there, and
 * another project's worker can keep serving its cached copy of Kestrel's scripts: the page then runs old code
 * against a new server (this happened on the owner's Mac). So, in development only, any worker on this origin
 * is removed and its caches dropped, and the page reloads once on fresh scripts.
 */
const DEV_NO_SW = `(function(){var n=navigator.serviceWorker;if(!n)return;n.getRegistrations().then(function(rs){if(!rs.length)return;
Promise.all(rs.map(function(r){return r.unregister()}).concat(window.caches?[caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))})]:[]))
.then(function(){if(n.controller&&!sessionStorage.getItem("kestrel:sw-cleared")){sessionStorage.setItem("kestrel:sw-cleared","1");location.reload()}})})})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body className="min-h-screen bg-paper text-ink">
        {process.env.NODE_ENV === "development" ? <script dangerouslySetInnerHTML={{ __html: DEV_NO_SW }} /> : null}
        {children}
      </body>
    </html>
  );
}
