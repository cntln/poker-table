// Keeps time for the table while its tab is in the background
let t; onmessage = e => { clearTimeout(t); t = setTimeout(() => postMessage(1), e.data); };
