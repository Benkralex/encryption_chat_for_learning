from websockets.asyncio.server import ServerConnection

class Key:
    key_str: str
    key_name: str

    def __init__(self, key_str: str, key_name: str):
        self.key_str = key_str
        self.key_name = key_name

class Connection:
    name: str
    public_keys: list[Key]
    conSocket: ServerConnection

    def __init__(self, name: str, public_keys: list[Key], conSocket: ServerConnection):
        self.name = name
        self.public_keys = public_keys
        self.conSocket = conSocket