from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import serialization, hashes

class Encryption:
    def encrypt(self, key: str, message: str) -> str:
        public_key = serialization.load_pem_public_key(
            key.encode(),
            backend=default_backend()
        )
        return public_key.encrypt(
            message,
            padding.OAEP(
                mgf=padding.MGF1(algorithm=hashes.SHA256()),
                algorithm=hashes.SHA256(),
                label=None
            )
        )
    
    def decrypt(self, key: str, message: str) -> str:
        private_key = serialization.load_pem_private_key(
            key.encode(),
            password=None,
            backend=default_backend()
        )
        return private_key.decrypt(
            message,
            padding.OAEP(
                mgf=padding.MGF1(algorithm=hashes.SHA256()),
                algorithm=hashes.SHA256(),
                label=None
            )
        )
    
    def generate_key_pair(self) -> (str):
        private_key = rsa.generate_private_key(
            public_exponent=65537,
            key_size=2048,
            backend=default_backend()
        )
        public_key = private_key.public_key()

        public_pem = public_key.public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo
        )
        private_pem = private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption()
        )

        return (public_pem.decode(), private_pem.decode())
    
if __name__ == "__main__":
    encryption = Encryption()
    public_key, private_key = encryption.generate_key_pair()
    message = "Hello, World!"
    encrypted_message = encryption.encrypt(public_key, message.encode())
    decrypted_message = encryption.decrypt(private_key, encrypted_message)
    print(f"Original Message: {message}")
    print(f"Public Key: {public_key}")
    print(f"Private Key: {private_key}")
    print(f"Encrypted Message: {encrypted_message.hex()}")
    print(f"Decrypted Message: {decrypted_message}")