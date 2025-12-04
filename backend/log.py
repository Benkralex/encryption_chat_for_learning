from datetime import datetime
import pathlib

def log(message: str, filename: str):
    message = f"[{datetime.now().strftime('%d/%m/%Y %H:%M:%S')}]: {message}"
    print(f"{message}")
    with open(f"{pathlib.Path(__file__).parent.resolve()}/logs/{filename}", "a") as file:
        file.write(message + "\n")
        file.flush()
        file.close()