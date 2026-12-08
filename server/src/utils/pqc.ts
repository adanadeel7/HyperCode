import crypto from "crypto";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";

export interface EncryptedPacket {
  iv: string;
  tag: string;
  ciphertext: string;
}

export const PQC_ALGORITHM = "X25519+ML-KEM-768 / AES-256-GCM";


export function generatePqcKeyPair(): {
  publicKey: Uint8Array;
  publicKeyBase64: string;
  secretKey: Uint8Array;
} {
  const { publicKey, secretKey } = ml_kem768_x25519.keygen();
  return {
    publicKey,
    publicKeyBase64: Buffer.from(publicKey).toString("base64"),
    secretKey,
  };
}


export function decapsulatePqcSecret(
  cipherTextBase64: string,
  secretKey: Uint8Array
): Uint8Array {
  const cipherText = new Uint8Array(Buffer.from(cipherTextBase64, "base64"));
  return ml_kem768_x25519.decapsulate(cipherText, secretKey);
}


export function encryptJsonWithAesGcm(
  sharedSecret: Uint8Array,
  payload: unknown
): EncryptedPacket {
  const iv = crypto.randomBytes(12); 
  const cipher = crypto.createCipheriv("aes-256-gcm", sharedSecret, iv);

  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag(); // 16-byte (128-bit) integrity tag

  return {
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
  };
}


export function decryptJsonWithAesGcm<T>(
  sharedSecret: Uint8Array,
  packet: EncryptedPacket
): T {
  const iv = Buffer.from(packet.iv, "base64");
  const tag = Buffer.from(packet.tag, "base64");
  const ciphertext = Buffer.from(packet.ciphertext, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", sharedSecret, iv);
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return JSON.parse(decrypted.toString("utf8")) as T;
}
