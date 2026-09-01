export type GoogleOverrider = (g: typeof google) => void


export default class GoogleNotifier {
    overriders: GoogleOverrider[] = []
    hasNotified = false
    addOverrider(overrider: GoogleOverrider): void {
        this.overriders.push(overrider)
    }
    notifyAll(g: typeof google | undefined): void {
        if (!g || this.hasNotified) {
            return
        }
        this.hasNotified = true
        this.overriders.forEach(override => override(g))
    }
    startObserving(): void {
        const tryNotify = (): boolean => {
            const g = (window as Window & { google?: typeof google }).google
            if (!g?.maps?.Map || !g.maps.StreetViewPanorama) {
                return false
            }
            this.notifyAll(g)
            return this.hasNotified
        }

        if (tryNotify()) {
            return
        }

        const observer = new MutationObserver((mutations) => {
            if (this.hasNotified) {
                observer.disconnect()
                return
            }
            const googleScript = grabGoogleScript(mutations)
            if (googleScript) {
                const oldOnload = googleScript.onload
                googleScript.onload = (event) => {
                    tryNotify()
                    if (oldOnload) {
                        oldOnload.call(googleScript, event)
                    }
                }
            }
            if (tryNotify()) {
                observer.disconnect()
            }
        })

        observer.observe(document.documentElement, { childList: true, subtree: true })

        const pollForGoogle = () => {
            if (this.hasNotified) {
                return
            }
            if (!tryNotify()) {
                window.setTimeout(pollForGoogle, 250)
            }
        }
        pollForGoogle()
    }
}

function grabGoogleScript(mutations: MutationRecord[]): HTMLScriptElement | null {
    for (const mutation of mutations) {
        for (const newNode of mutation.addedNodes) {
            const asScript = newNode as HTMLScriptElement
            if (asScript && asScript.src && asScript.src.startsWith('https://maps.googleapis.com/')) {
                return asScript
            }
        }
    }
    return null
}
