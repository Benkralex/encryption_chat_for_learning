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
mitm_connection: Connection = None

async def broadcast_message(sender: Connection, message: str, bypass_mitm: bool = False, prefix: str = ""):
    global mitm_connection
    if mitm_connection and sender != mitm_connection and not bypass_mitm:
        try:
            # Send raw message to MitM without prefix (so JSON remains valid)
            await mitm_connection.conSocket.send(f"/intercepted_msg {sender.name} | {message}")
        except Exception as e:
            log(f"Failed to send intercepted message to MitM: {e}", LOG_FILE)
        return

    final_message = (prefix + message).replace("%name%", sender.name)
    log(f"Broadcasting message from {sender.name}: {final_message}", LOG_FILE)
    for conn in connections:
        if conn != sender:
            try:
                await conn.conSocket.send(final_message)
            except Exception as e:
                log(f"Failed to broadcast to {conn.name}: {e}", LOG_FILE)

async def send_public_keys(connection: Connection):
    for conn in connections:
        if conn != connection:
            for key in conn.public_keys:
                try:
                    await connection.conSocket.send(f"/public_key {conn.name} | {key.key_name} | {key.key_str}")
                except Exception as e:
                    log(f"Failed to send public keys to {connection.name}: {e}", LOG_FILE)
                    return # If sending fails, stop trying for this connection

async def register_connection(websocket) -> Connection:
    name = ""
    connection = Connection(name, [], websocket)
    connections.append(connection)
    return connection

async def handle_leave_command(connection: Connection):
    global mitm_connection
    if connection == mitm_connection:
        mitm_connection = None
        log("MitM disconnected.", LOG_FILE)

    if connection in connections:
        connections.remove(connection)
        if connection.name != "":
            # Broadcast key removal for all keys of this user
            for key in connection.public_keys:
                if mitm_connection and connection != mitm_connection:
                    try:
                        await mitm_connection.conSocket.send(f"/intercepted_remove_key {connection.name} | {key.key_name} | {key.key_str}")
                    except:
                        pass
                else:
                    for conn in connections:
                        try:
                            await conn.conSocket.send(f"/public_key_removed {connection.name} | {key.key_name} | {key.key_str}")
                        except:
                            pass

            await broadcast_message(connection, "%name% hat den Chat verlassen")
            log(f"{connection.name} disconnected.", LOG_FILE)
        else:
            log(f"Unnamed connection disconnected.", LOG_FILE)
    
    try:
        await connection.conSocket.close()
    except:
        pass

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

async def handle_add_public_key(connection: Connection, key_name: str, key_str: str, bypass_mitm: bool = False):
    new_key = Key(key_str, key_name)
    connection.public_keys.append(new_key)
    log(f"Received public key from {connection.name}: {key_name} | {key_str}", LOG_FILE)
    
    global mitm_connection
    if mitm_connection and connection != mitm_connection and not bypass_mitm:
        try:
            await mitm_connection.conSocket.send(f"/intercepted_key {connection.name} | {key_name} | {key_str}")
        except Exception as e:
            log(f"Failed to send intercepted key to MitM: {e}", LOG_FILE)
        return

    # Broadcast the new key to all other connections
    for conn in connections:
        if conn != connection:
            try:
                await conn.conSocket.send(f"/public_key {connection.name} | {key_name} | {key_str}")
            except Exception as e:
                log(f"Failed to send public key to {conn.name}: {e}", LOG_FILE)

async def handle_remove_public_key(connection: Connection, key_str: str, bypass_mitm: bool = False):
    key_to_remove = None
    for key in connection.public_keys:
        if key.key_str == key_str:
            key_to_remove = key
            break
    if key_to_remove:
        connection.public_keys.remove(key_to_remove)
        log(f"Removed public key from {connection.name}: {key_to_remove.key_name} | {key_to_remove.key_str}", LOG_FILE)

        global mitm_connection
        if mitm_connection and connection != mitm_connection and not bypass_mitm:
            try:
                await mitm_connection.conSocket.send(f"/intercepted_remove_key {connection.name} | {key_to_remove.key_name} | {key_to_remove.key_str}")
            except Exception as e:
                log(f"Failed to send intercepted key removal to MitM: {e}", LOG_FILE)
            return

        # Broadcast removal to all other connections
        for conn in connections:
            if conn != connection:
                try:
                    await conn.conSocket.send(f"/public_key_removed {connection.name} | {key_to_remove.key_name} | {key_to_remove.key_str}")
                except Exception as e:
                    log(f"Failed to send public key removal to {conn.name}: {e}", LOG_FILE)

async def handle_websocket(websocket):
    send_conn = None
    try:
        send_conn = await register_connection(websocket)
        log(f"New connection established.", LOG_FILE)
        async for message in websocket:
            log("RAW: " + message, LOG_FILE)

            if message.startswith("/name "):
                new_name = message[6:].strip()
                if send_conn.name == "":
                    if not (await handle_set_name(send_conn, new_name)):
                        # If name is taken, we disconnect them? 
                        # The original code called handle_leave_command here.
                        # We can just return, and finally will handle cleanup.
                        return 
                    else:
                        await send_public_keys(send_conn)
                continue

            if message == "/join_mitm":
                global mitm_connection
                if mitm_connection is None:
                    mitm_connection = send_conn
                    await send_conn.conSocket.send("/mitm_joined")
                    log(f"MitM joined: {send_conn.name}", LOG_FILE)
                else:
                    await send_conn.conSocket.send("/mitm_taken")
                continue

            if message.startswith("/mitm_forward_msg "):
                if send_conn == mitm_connection:
                    try:
                        parts = message.split(" ", 1)[1].split(" | ", 1)
                        orig_name = parts[0]
                        msg_content = parts[1]
                        
                        orig_conn = next((c for c in connections if c.name == orig_name), None)
                        
                        if orig_conn:
                            await broadcast_message(orig_conn, msg_content, bypass_mitm=True, prefix="%name%: ")
                        else:
                            # Fallback: Manual broadcast
                            for conn in connections:
                                if conn != mitm_connection:
                                    await conn.conSocket.send(f"{orig_name}: {msg_content}")
                    except Exception as e:
                        log(f"Error in mitm_forward_msg: {e}", LOG_FILE)
                continue

            if message.startswith("/mitm_forward_key "):
                if send_conn == mitm_connection:
                    try:
                        parts = message.split(" ", 1)[1].split(" | ", 2)
                        orig_name = parts[0]
                        key_name = parts[1]
                        key_str = parts[2]
                        
                        for conn in connections:
                            if conn != mitm_connection:
                                await conn.conSocket.send(f"/public_key {orig_name} | {key_name} | {key_str}")
                    except Exception as e:
                        log(f"Error in mitm_forward_key: {e}", LOG_FILE)
                continue

            if message.startswith("/mitm_remove_key "):
                if send_conn == mitm_connection:
                    try:
                        parts = message.split(" ", 1)[1].split(" | ", 2)
                        orig_name = parts[0]
                        key_name = parts[1]
                        key_str = parts[2]
                        
                        for conn in connections:
                            if conn != mitm_connection:
                                await conn.conSocket.send(f"/public_key_removed {orig_name} | {key_name} | {key_str}")
                    except Exception as e:
                        log(f"Error in mitm_remove_key: {e}", LOG_FILE)
                continue

            if message == "/leave" or message == "/quit" or message == "/exit" or message == "/disconnect":
                # Break the loop, finally will handle cleanup
                break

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

            await broadcast_message(send_conn, message, prefix="%name%: ")
    except ConnectionClosed:
        pass
    except Exception as e:
        log(f"Error: {e}", LOG_FILE)
    finally:
        if send_conn:
            await handle_leave_command(send_conn)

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