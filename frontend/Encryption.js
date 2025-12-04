class Encryption {
    constructor() {
        this.algorithm = {
            name: "RSA-OAEP",
            hash: "SHA-256"
        };
        this.signAlgorithm = {
            name: "RSA-PSS",
            saltLength: 32
        };
    }

    async generateKeyPair() {
        // We generate for OAEP (Encryption) primarily. 
        // To support signing with the same key material, we will export/import as needed.
        const keyPair = await window.crypto.subtle.generateKey(
            {
                name: "RSA-OAEP",
                modulusLength: 2048,
                publicExponent: new Uint8Array([1, 0, 1]),
                hash: "SHA-256"
            },
            true,
            ["encrypt", "decrypt"]
        );

        const publicKeyBuffer = await window.crypto.subtle.exportKey("spki", keyPair.publicKey);
        const privateKeyBuffer = await window.crypto.subtle.exportKey("pkcs8", keyPair.privateKey);

        return {
            publicKey: this._arrayBufferToPem(publicKeyBuffer, "PUBLIC KEY"),
            privateKey: this._arrayBufferToPem(privateKeyBuffer, "PRIVATE KEY")
        };
    }

    async encrypt(keyPem, message) {
        const isPrivateKey = keyPem.includes("PRIVATE KEY");
        
        // Prepare data
        let data;
        if (typeof message === 'string') {
            data = new TextEncoder().encode(message);
        } else if (message instanceof Uint8Array) {
            data = message;
        } else if (message instanceof ArrayBuffer) {
            data = new Uint8Array(message);
        } else if (typeof message === 'object') {
             data = new TextEncoder().encode(JSON.stringify(message));
        }

        if (isPrivateKey) {
            // "Encrypt" with Private Key = SIGN (RSA-PSS)
            // We wrap the content and signature into a single blob
            const privateKey = await this._importPrivateKey(keyPem, "sign");
            const signature = await window.crypto.subtle.sign(
                this.signAlgorithm,
                privateKey,
                data
            );
            
            const packageObj = {
                content: this._arrayBufferToBase64(data.buffer || data),
                signature: this._arrayBufferToBase64(signature)
            };
            
            // Return as ArrayBuffer (encoded JSON)
            return new TextEncoder().encode(JSON.stringify(packageObj)).buffer;
        } else {
            // "Encrypt" with Public Key = HYBRID ENCRYPTION (AES-GCM + RSA-OAEP)
            // Solves RSA size limit issues
            
            // 1. Generate AES Key
            const aesKey = await window.crypto.subtle.generateKey(
                { name: "AES-GCM", length: 256 },
                true,
                ["encrypt", "decrypt"]
            );
            
            // 2. Encrypt Data with AES
            const iv = window.crypto.getRandomValues(new Uint8Array(12));
            const encryptedData = await window.crypto.subtle.encrypt(
                { name: "AES-GCM", iv: iv },
                aesKey,
                data
            );
            
            // 3. Encrypt AES Key with RSA Public Key
            const publicKey = await this._importPublicKey(keyPem, "encrypt");
            const rawAesKey = await window.crypto.subtle.exportKey("raw", aesKey);
            const encryptedKey = await window.crypto.subtle.encrypt(
                { name: "RSA-OAEP" },
                publicKey,
                rawAesKey
            );
            
            // 4. Package
            const packageObj = {
                iv: this._arrayBufferToBase64(iv),
                k: this._arrayBufferToBase64(encryptedKey),
                d: this._arrayBufferToBase64(encryptedData)
            };
            
            return new TextEncoder().encode(JSON.stringify(packageObj)).buffer;
        }
    }

    async decrypt(keyPem, encryptedMessage) {
        const isPrivateKey = keyPem.includes("PRIVATE KEY");
        
        // Ensure encryptedMessage is ArrayBuffer
        let buffer = encryptedMessage;
        if (typeof encryptedMessage === 'string') {
            buffer = this._base64ToArrayBuffer(encryptedMessage);
        }

        if (isPrivateKey) {
            // Standard Decryption with Private Key
            const privateKey = await this._importPrivateKey(keyPem, "decrypt");
            
            // Try to parse as Hybrid Package first
            try {
                const jsonStr = new TextDecoder().decode(buffer);
                // Basic check to avoid JSON.parse on garbage
                if (jsonStr.trim().startsWith("{")) {
                    const pkg = JSON.parse(jsonStr);
                    if (pkg.iv && pkg.k && pkg.d) {
                        // Hybrid Decrypt
                        const encryptedKey = this._base64ToArrayBuffer(pkg.k);
                        const encryptedData = this._base64ToArrayBuffer(pkg.d);
                        const iv = this._base64ToArrayBuffer(pkg.iv);
                        
                        // Decrypt AES Key
                        const rawAesKey = await window.crypto.subtle.decrypt(
                            { name: "RSA-OAEP" },
                            privateKey,
                            encryptedKey
                        );
                        
                        const aesKey = await window.crypto.subtle.importKey(
                            "raw",
                            rawAesKey,
                            { name: "AES-GCM" },
                            false,
                            ["decrypt"]
                        );
                        
                        // Decrypt Data
                        const decrypted = await window.crypto.subtle.decrypt(
                            { name: "AES-GCM", iv: iv },
                            aesKey,
                            encryptedData
                        );
                        
                        return this._decodeResult(decrypted);
                    }
                }
            } catch (e) {
                // Not Hybrid or Parse Failed -> Fallback to Legacy RSA
            }

            // Legacy RSA Decrypt (Direct)
            try {
                const decrypted = await window.crypto.subtle.decrypt(
                    { name: "RSA-OAEP" },
                    privateKey,
                    buffer
                );
                return this._decodeResult(decrypted);
            } catch(e) {
                throw new Error("Decryption failed (Wrong Key or Invalid Format)");
            }

        } else {
            // "Decrypt" with Public Key = VERIFY
            // We expect the buffer to be a JSON string of {content, signature}
            try {
                const jsonStr = new TextDecoder().decode(buffer);
                if (!jsonStr.trim().startsWith("{")) throw new Error("Not a JSON object");
                
                const packageObj = JSON.parse(jsonStr);
                
                if (!packageObj.signature || !packageObj.content) throw new Error("Not a signed package");

                const publicKey = await this._importPublicKey(keyPem, "verify");
                const signature = this._base64ToArrayBuffer(packageObj.signature);
                const data = this._base64ToArrayBuffer(packageObj.content);

                const isValid = await window.crypto.subtle.verify(
                    this.signAlgorithm,
                    publicKey,
                    signature,
                    data
                );

                if (isValid) {
                    return this._decodeResult(data);
                } else {
                    throw new Error("Invalid Signature");
                }
            } catch (e) {
                throw new Error("Verification failed: " + e.message);
            }
        }
    }

    _decodeResult(buffer) {
        try {
            const text = new TextDecoder().decode(buffer);
            try {
                return JSON.parse(text);
            } catch(e) {
                return text;
            }
        } catch (e) {
            return buffer;
        }
    }

    // Legacy/Internal methods (kept for compatibility if needed, but logic moved to encrypt/decrypt)
    async sign(privateKeyPem, message) { return this.encrypt(privateKeyPem, message); }
    async verify(publicKeyPem, signedPackage) { return this.decrypt(publicKeyPem, signedPackage); }


    // Helper methods
    _arrayBufferToPem(buffer, type) {
        const base64 = this._arrayBufferToBase64(buffer);
        const chunks = base64.match(/.{1,64}/g).join('\n');
        return `-----BEGIN ${type}-----\n${chunks}\n-----END ${type}-----`;
    }

    _pemToArrayBuffer(pem) {
        const base64 = pem.replace(/-----BEGIN [^-]+-----|-----END [^-]+-----|\s/g, '');
        return this._base64ToArrayBuffer(base64);
    }

    async _importPublicKey(pem, usage) {
        const binaryDer = this._pemToArrayBuffer(pem);
        
        if (usage === "encrypt") {
            return window.crypto.subtle.importKey(
                "spki",
                binaryDer,
                this.algorithm,
                true,
                ["encrypt"]
            );
        } else if (usage === "verify") {
             return window.crypto.subtle.importKey(
                "spki",
                binaryDer,
                { name: "RSA-PSS", hash: "SHA-256" },
                true,
                ["verify"]
            );
        }
    }

    async _importPrivateKey(pem, usage) {
        const binaryDer = this._pemToArrayBuffer(pem);
        if (usage === "decrypt") {
            return window.crypto.subtle.importKey(
                "pkcs8",
                binaryDer,
                this.algorithm,
                true,
                ["decrypt"]
            );
        } else if (usage === "sign") {
            return window.crypto.subtle.importKey(
                "pkcs8",
                binaryDer,
                { name: "RSA-PSS", hash: "SHA-256" },
                true,
                ["sign"]
            );
        }
    }

    _arrayBufferToBase64(buffer) {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const len = bytes.byteLength;
        for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return window.btoa(binary);
    }

    _base64ToArrayBuffer(base64) {
        const binaryString = window.atob(base64);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes.buffer;
    }
}

// Example usage:
// (async () => {
//     const encryption = new Encryption();
//     const { publicKey, privateKey } = await encryption.generateKeyPair();
//     const message = "Hello, World!";
//     const encryptedMessage = await encryption.encrypt(publicKey, message);
//     const decryptedMessage = await encryption.decrypt(privateKey, encryptedMessage);
//     console.log("Original Message:", message);
//     console.log("Encrypted Message (hex):", Array.from(new Uint8Array(encryptedMessage)).map(b => b.toString(16).padStart(2, '0')).join(''));
//     console.log("Decrypted Message:", decryptedMessage);
// })();
