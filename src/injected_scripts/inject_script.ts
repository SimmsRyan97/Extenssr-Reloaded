// Injects a script directly into the DOM.
function injectScript(filename: string): void {
    const existingScript = document.querySelector(`script[data-extenssr-script="${filename}"]`)
    if (existingScript) {
        return
    }
    const script = document.createElement('script')
    script.setAttribute('data-extenssr-script', filename)
    script.async = false
    script.defer = false
    script.type = 'text/javascript'
    script.src = chrome.runtime.getURL(filename)
    script.onload = () => {
        console.log(`[Extenssr] Injected ${filename}`)
    }
    script.onerror = () => {
        console.error(`[Extenssr] Failed to inject ${filename}`)
    }
    const parent = document.documentElement || document.head || document.body
    if (parent.firstChild) {
        parent.insertBefore(script, parent.firstChild)
    } else {
        parent.appendChild(script)
    }
}

export default function injectAllScripts(): void {
    injectScript('inject_main.bundle.js')
}