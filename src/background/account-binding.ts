// Protect only the minimal, allowlisted same-account hint across browser restarts.
// Auth tokens never enter this module. The key stays on the extension origin.
export interface EncryptedBinding {
  format: 'gcm-v1'
  iv: number[]
  ciphertext: number[]
}

let keyPromise: Promise<CryptoKey> | undefined

async function keyTransaction(remove: boolean, candidate?: CryptoKey): Promise<CryptoKey | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('yuanpick-local', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('keys')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
  try {
    return await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const tx = db.transaction('keys', 'readwrite')
      const store = tx.objectStore('keys')
      let key: CryptoKey | undefined
      tx.oncomplete = () => resolve(key)
      tx.onabort = () => reject(tx.error)
      if (remove) store.delete('binding')
      else {
        const read = store.get('binding')
        read.onsuccess = () => {
          key = read.result as CryptoKey | undefined
          if (!key && candidate) {
            key = candidate
            store.add(key, 'binding')
          }
        }
      }
    })
  } finally { db.close() }
}

function bindingKey() {
  keyPromise ??= (async () => {
    const existing = await keyTransaction(false)
    if (existing) return existing
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt','decrypt'])
    const saved = await keyTransaction(false, key)
    if (!saved) throw Error('Could not initialize local account storage')
    return saved
  })().catch(error => { keyPromise = undefined; throw error })
  return keyPromise
}

export async function clearBindingKey() {
  keyPromise = undefined
  await keyTransaction(true)
}

export async function sealBinding(binding: object): Promise<EncryptedBinding> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = new TextEncoder().encode(JSON.stringify(binding))
  const result = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await bindingKey(), bytes)
  return { format: 'gcm-v1', iv: [...iv], ciphertext: [...new Uint8Array(result)] }
}

export async function openBinding(value: unknown): Promise<unknown> {
  const sealed = value as EncryptedBinding | undefined
  if (sealed?.format !== 'gcm-v1' || sealed.iv?.length !== 12 || !Array.isArray(sealed.ciphertext)) {
    throw Error('Invalid local account binding')
  }
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(sealed.iv) },
    await bindingKey(), new Uint8Array(sealed.ciphertext))
  return JSON.parse(new TextDecoder().decode(plain))
}
