import { Html, Head, Main, NextScript } from 'next/document';

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        <meta name="description" content="VeriFlow — Institutional RWA Financing on Avalanche. Multi-Agent AI verification, SHA-256 duplicate fraud detection, and ZK-Privacy (ZK-SNARKs)." />

        {/* Brand icon (browser tab) */}
        <link rel="icon" type="image/png" href="/logo.png" />
        <link rel="apple-touch-icon" href="/logo.png" />
        <meta name="theme-color" content="#050505" />

        {/* Social / link previews */}
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="VeriFlow" />
        <meta property="og:title" content="VeriFlow — Institutional RWA Financing on Avalanche" />
        <meta property="og:description" content="Turn verified business invoices into programmable on-chain liquidity. Multi-agent AI fraud detection, LLM credit underwriting, ZK-SNARK privacy, and live USDC vaults on Avalanche Fuji." />
        <meta property="og:url" content="https://veriflow-avax-chain.vercel.app" />
        <meta property="og:image" content="https://veriflow-avax-chain.vercel.app/logo.png" />
        <meta name="twitter:card" content="summary" />
        <meta name="twitter:title" content="VeriFlow — RWA Financing on Avalanche" />
        <meta name="twitter:description" content="Verified invoices → programmable on-chain liquidity. AI fraud detection, ZK-SNARK privacy, live USDC vaults on Avalanche Fuji." />
        <meta name="twitter:image" content="https://veriflow-avax-chain.vercel.app/logo.png" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
