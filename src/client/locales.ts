/** Client copy dictionaries, loaded from the package `locales/` JSON files. */
import en from '../../locales/en.json'
import zh from '../../locales/zh.json'

/** Locale namespace registered on the shell's locale service. */
export const NS = 'redline'

/** Flat dictionaries keyed by locale id. */
export const DICTIONARIES: Record<string, Record<string, string>> = { zh, en }
