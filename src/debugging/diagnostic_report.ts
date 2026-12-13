import { ChromeStorage } from 'storage/chrome_storage'
import ContentAndBackgroundMessageBroker from 'messaging/content_to_background_broker'

const effectKeys = [
    'pixelateMap', 'pixelateScale', 'toon', 'toonScale', 'grayscale', 'invert', 'sepia', 'mirror',
    'fisheye', 'chromaticAberration', 'sobel', 'drunk', 'vignette', 'water', 'bloom', 'min',
    'motionBlur', 'scramble', 'snowing', 'aiOverlay', 'hideCompass', 'enableAccessibilityMode',
    'focusRingEnabled', 'focusRingSize', 'focusRingShape', 'blinkEnabled', 'blinkMode',
    'blinkTimeSeconds', 'blinkDecreaseStepSeconds', 'blinkMinTimeSeconds', 'blinkRandomMaxSeconds',
    'blinkRoundDelaySeconds', 'randomizer', 'challengeSeedEnabled',
] as const

export async function createDiagnosticReport(storage: ChromeStorage, broker: ContentAndBackgroundMessageBroker): Promise<object> {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl')
    const rendererInfo = gl?.getExtension('WEBGL_debug_renderer_info')
    const device = navigator as Navigator & {
        deviceMemory?: number
        userAgentData?: { getHighEntropyValues: (hints: string[]) => Promise<object> }
    }
    const browserDetails = device.userAgentData
        ? device.userAgentData.getHighEntropyValues(['fullVersionList', 'platformVersion', 'architecture', 'bitness']).catch(error => {
            console.warn('[Extenssr] Detailed browser information is unavailable.', error)
            return null
        })
        : Promise.resolve(null)
    const [logs, events, diagnostics, browser] = await Promise.all([
        storage.getValue('logs'),
        storage.getValue('events'),
        broker.sendExternalMessage('getDiagnostics', undefined),
        browserDetails,
    ])
    if (!diagnostics) {
        throw new Error('The background service did not return diagnostics. Reload the extension and try again.')
    }
    return {
        generatedAt: new Date().toISOString(),
        extensionVersion: chrome.runtime.getManifest().version,
        environment: {
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            browser,
            logicalCores: navigator.hardwareConcurrency,
            memoryGB: device.deviceMemory ?? null,
            screen: { width: screen.width, height: screen.height, pixelRatio: window.devicePixelRatio },
            graphics: gl ? {
                renderer: gl.getParameter(rendererInfo ? rendererInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
                vendor: gl.getParameter(rendererInfo ? rendererInfo.UNMASKED_VENDOR_WEBGL : gl.VENDOR),
            } : null,
        },
        settings: Object.fromEntries(effectKeys.map(key => [key, storage.getCachedValue(key)])),
        diagnostics,
        logs,
        events,
    }
}
