/// <reference types="vite/client" />

import type { CraftcApi } from '../shared/types'

declare global {
  interface Window {
    craftc: CraftcApi
  }
}

export {}
