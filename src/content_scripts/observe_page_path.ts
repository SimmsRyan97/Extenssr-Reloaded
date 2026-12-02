export function observePagePath(onPathChange: (path: string) => void): void {
    let lastPath: string | null = null
    const checkPath = () => {
        const path = window.location.pathname
        if (path !== lastPath) {
            lastPath = path
            onPathChange(path)
        }
    }
    const observer = new MutationObserver(checkPath)
    observer.observe(document.documentElement, { childList: true, subtree: true })
    window.addEventListener('popstate', checkPath)
    checkPath()
}
