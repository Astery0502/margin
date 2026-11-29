import { sourceUrl } from '../sources/urls.js';

export function readerUrl(url) {
  const source = sourceUrl(url);
  if (!source) throw new Error('Open a PDF file or a PDF website first.');
  const target = new URL(chrome.runtime.getURL('pdf/reader.html'));
  target.searchParams.set('url', source);
  return target.href;
}

// Cache Storage accepts HTTP keys only; document identity remains the original URL.
export function pdfCacheUrl(url) {
  return url.startsWith('file:') ? `https://pi.invalid/local-pdf?url=${encodeURIComponent(url)}` : url;
}
