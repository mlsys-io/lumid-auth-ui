// save-text — hand a block of text to the reader: a file download, or the clipboard (Compare's Copy / Download).
// A Blob + object URL (the real app, not an artifact sandbox); the clipboard API where the page may use it,
// else a hidden textarea and execCommand (http, an old webview, a denied permission).

export function downloadText(name: string, text: string, mime = "text/plain"): void {
	const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
	const a = document.createElement("a");
	a.href = url; a.download = name; a.rel = "noopener";
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** True when the text reached the clipboard. */
export async function copyText(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
	} catch { /* fall through to the old way */ }
	try {
		const t = document.createElement("textarea");
		t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
		document.body.appendChild(t);
		t.select();
		const ok = document.execCommand("copy");
		t.remove();
		return ok;
	} catch { return false; }
}
