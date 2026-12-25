import productsJson from '../products.json'
import type { LanguageId } from './types'

export type ProductId = 'full' | 'c' | 'cpp' | 'java' | 'python'
export type DedicatedProductId = Exclude<ProductId, 'full'>

export interface DedicatedProduct {
  id: DedicatedProductId
  language: LanguageId
  productName: string
  mark: string
  tagline: string
  description: string
  aiRole: string
  appId: string
  appExeName: string
  assetNamePattern: string
  owner: string
  repo: string
  pagesBase: string
  starterDirName: string
  runtimeResources: string[]
  accent: string
  accentStrong: string
  accentSoft: string
  icon: string
  keywords: string[]
  /** 可选：产品专属的 AI 示例生成提示词（覆盖语言默认提示）。 */
  examplePrompt?: string
}

declare const __CRAFTC_PRODUCT__: string | undefined

export const DEDICATED_PRODUCTS = productsJson as unknown as Record<
  DedicatedProductId,
  DedicatedProduct
>

export const DEDICATED_PRODUCT_IDS: DedicatedProductId[] = [
  'c',
  'cpp',
  'java',
  'python',
]

export function normalizeProductId(value: string | undefined | null): ProductId {
  const candidate = String(value ?? '').trim().toLowerCase()
  if (candidate in DEDICATED_PRODUCTS) {
    return candidate as DedicatedProductId
  }
  return 'full'
}

/** 构建期通过 Vite define 注入；源码直接运行/测试时为 full（完整多语言版）。 */
export const PRODUCT_ID: ProductId = normalizeProductId(
  typeof __CRAFTC_PRODUCT__ === 'string' ? __CRAFTC_PRODUCT__ : 'full',
)

export const PRODUCT: DedicatedProduct | null =
  PRODUCT_ID === 'full' ? null : DEDICATED_PRODUCTS[PRODUCT_ID]

export const PRODUCT_NAME = PRODUCT?.productName ?? 'CraftC Pro'

/** 该版本允许的语言：完整版允许全部，专属版只允许自己的语言。 */
export function productAllowsLanguage(language: LanguageId | null): boolean {
  if (!language) return true
  if (!PRODUCT) return true
  return language === PRODUCT.language
}

export function productAllowedLanguages(): LanguageId[] {
  if (!PRODUCT) return ['c', 'cpp', 'java', 'python']
  return [PRODUCT.language]
}

/** 渲染层判断工程内文件是否属于当前产品的语言（专属版只展示自己的语言入口）。 */
export function productAllowsFile(relativePath: string): boolean {
  if (!PRODUCT) return true
  const ext = relativePath.split('.').at(-1)?.toLowerCase() ?? ''
  const language: Record<string, LanguageId> = {
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    cc: 'cpp',
    cxx: 'cpp',
    hpp: 'cpp',
    hh: 'cpp',
    hxx: 'cpp',
    java: 'java',
    py: 'python',
  }
  const fileLanguage = language[ext]
  if (!fileLanguage) return false
  // C++ 工程常包含 .h 头文件（按语言映射为 c），在 C++ 专属版中同样视为工程源码。
  if (PRODUCT.language === 'cpp' && fileLanguage === 'c' && ext === 'h') return true
  return fileLanguage === PRODUCT.language
}
