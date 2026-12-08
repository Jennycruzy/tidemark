import { Buffer } from 'buffer'

// Some shared modules read Buffer when they load, so this runs before any of them.
;(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer
