from datetime import datetime

### Configuration
SERVER_HOST = "localhost"
SERVER_PORT = 8765
LOG_FILE = datetime.today().strftime('%d_%m_%Y_%H_%M_%S') + ".txt"
####

import asyncio
from websockets.asyncio.server import serve
from websockets import ConnectionClosed
import os
import pathlib
from log import *
from Connection import *
from Encryption import *

connections: list[Connection] = []

async def broadcast_message(sender: Connection, message: str):
    message = message.replace("%name%", sender.name)
    log(f"Broadcasting message from {sender.name}: {message}", LOG_FILE)
    for conn in connections:
        if conn != sender:
            await conn.conSocket.send(message)

async def send_public_keys(connection: Connection):
    for conn in connections:
        if conn != connection:
            for key in conn.public_keys:
                await connection.conSocket.send(f"/public_key {conn.name} | {key.key_name} | {key.key_str}")

async def register_connection(websocket) -> Connection:
    name = ""
    connection = Connection(name, [], websocket)
    connections.append(connection)
    return connection

async def handle_leave_command(connection: Connection):
    connections.remove(connection)
    if connection.name != "":
        await broadcast_message(connection, "%name% hat den Chat verlassen")
        log(f"{connection.name} disconnected.", LOG_FILE)
    else:
        log(f"Unnamed connection disconnected.", LOG_FILE)
    await connection.conSocket.close()

async def handle_set_name(connection: Connection, name: str) -> bool:
    if any(conn.name == name for conn in connections):
        await connection.conSocket.send(f"/name_taken")
        log(f"Failed to set name for unnamed connection {name} (name taken).", LOG_FILE)
        return False
    connection.name = name
    log(f"Unnamed connection named to {name}.", LOG_FILE)
    await broadcast_message(connection, "%name% hat den Chat betreten")
    await connection.conSocket.send(f"/name_set")
    return True

async def handle_add_public_key(connection: Connection, key_name: str, key_str: str):
    new_key = Key(key_str, key_name)
    connection.public_keys.append(new_key)
    log(f"Received public key from {connection.name}: {key_name} | {key_str}", LOG_FILE)
    
    # Broadcast the new key to all other connections
    for conn in connections:
        if conn != connection:
            await conn.conSocket.send(f"/public_key {connection.name} | {key_name} | {key_str}")

    await send_public_keys(connection)

async def handle_remove_public_key(connection: Connection, key_str: str):
    key_to_remove = None
    for key in connection.public_keys:
        if key.key_str == key_str:
            key_to_remove = key
            break
    if key_to_remove:
        connection.public_keys.remove(key_to_remove)
        log(f"Removed public key from {connection.name}: {key_to_remove.key_name} | {key_to_remove.key_str}", LOG_FILE)
        # Broadcast removal to all other connections
        for conn in connections:
            if conn != connection:
                await conn.conSocket.send(f"/public_key_removed {connection.name} | {key_to_remove.key_name} | {key_to_remove.key_str}")
        await send_public_keys(connection)

async def handle_websocket(websocket):
    try:
        send_conn = await register_connection(websocket)
        log(f"New connection established.", LOG_FILE)
        async for message in websocket:
            log("RAW: " + message, LOG_FILE)

            if message.startswith("/name "):
                new_name = message[6:].strip()
                if send_conn.name == "":
                    if not (await handle_set_name(send_conn, new_name)):
                        await handle_leave_command(send_conn)
                    else:
                        for conn in connections:
                            await send_public_keys(conn)
                continue

            if message == "/leave" or message == "/quit" or message == "/exit" or message == "/disconnect":
                await handle_leave_command(send_conn)
                continue

            if send_conn.name == "":
                await websocket.send("/set_name_first")
                log(f"Unnamed connection tried to send message: {message}", LOG_FILE)
                continue

            if message.startswith("/add_public_key "):
                try:
                    key_name, key_str = message.split(" ", 1)[1].split(" | ", 1)
                    await handle_add_public_key(send_conn, key_name, key_str)
                except ValueError:
                    log(f"Invalid /add_public_key format from {send_conn.name}: {message}", LOG_FILE)
                continue

            if message.startswith("/remove_public_key "):
                key_str = message.split(" ", 1)[1]
                await handle_remove_public_key(send_conn, key_str)
                continue

            await broadcast_message(send_conn, "%name%: " + message)
    except ConnectionClosed:
        await handle_leave_command(send_conn)
    except Exception as e:
        log(f"Error: {e}", LOG_FILE)

async def main():
    async with serve(handle_websocket, SERVER_HOST, SERVER_PORT):
        await asyncio.Future()

if __name__ == "__main__":
    log(f"Starting server on {SERVER_HOST}:{SERVER_PORT}", LOG_FILE)
    print(f"Logging to {pathlib.Path(__file__).parent.resolve()}/logs/{LOG_FILE}")
    
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nServer stopped by user")