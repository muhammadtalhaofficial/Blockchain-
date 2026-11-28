import Head from 'next/head';
import '../styles/globals.css';

export default function VeriFlowApp({ Component, pageProps }) {
  return (
    <>
      <Head>
        <title>VeriFlow — RWA Financing on Avalanche</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <Component {...pageProps} />
    </>
  );
}
