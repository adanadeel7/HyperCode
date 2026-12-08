import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";

export interface EncryptedPacket {
  iv: string;
  tag: string;
  ciphertext: string;
}

export const PQC_ALGORITHM = "X25519+ML-KEM-768 / AES-256-GCM";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}


export async function encapsulatePqcKey(serverPublicKeyBase64: string): Promise<{
  cipherTextBase64: string;
  aesKey: CryptoKey;
}> {
  const serverPublicKey = base64ToBytes(serverPublicKeyBase64);
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(serverPublicKey);

  const rawSecret = new Uint8Array(sharedSecret);
  const aesKey = await crypto.subtle.importKey(
    "raw",
    rawSecret.buffer,
    { name: "AES-GCM" },
    false, 
    ["encrypt", "decrypt"]
  );

  sharedSecret.fill(0);
  rawSecret.fill(0);

  return {
    cipherTextBase64: bytesToBase64(cipherText),
    aesKey,
  };
}


export async function encryptJsonWithAesGcm(
  aesKey: CryptoKey,
  payload: unknown
): Promise<EncryptedPacket> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));

  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    aesKey,
    plaintext
  );

  const combined = new Uint8Array(encryptedBuffer);
  const ciphertext = combined.slice(0, combined.length - 16);
  const tag = combined.slice(combined.length - 16);

  return {
    iv: bytesToBase64(iv),
    tag: bytesToBase64(tag),
    ciphertext: bytesToBase64(ciphertext),
  };
}


export async function decryptJsonWithAesGcm<T>(
  aesKey: CryptoKey,
  packet: EncryptedPacket
): Promise<T> {
  const iv = base64ToBytes(packet.iv);
  const ciphertext = base64ToBytes(packet.ciphertext);
  const tag = base64ToBytes(packet.tag);

  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext, 0);
  combined.set(tag, ciphertext.length);

  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer, tagLength: 128 },
    aesKey,
    combined
  );

  const json = new TextDecoder().decode(decryptedBuffer);
  return JSON.parse(json) as T;
}
