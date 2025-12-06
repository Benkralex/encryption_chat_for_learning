const ipInput = document.getElementById("ip");
const portInput = document.getElementById("port");
const connectBtn = document.getElementById("connect-btn");
const statusText = document.getElementById("statusText");
const statusDot = document.getElementById("statusDot");
const interceptedContainer = document.getElementById("intercepted-container");
const logContainer = document.getElementById("log-container");
const myKeysContainer = document.getElementById("my-keys");
const realKeysContainer = document.getElementById("real-keys-list");
const themeToggle = document.getElementById("themeToggle");

let socket = null;
const encryption = new Encryption();
let myKeys = []; // { name, publicKey, privateKey }

// Key Store for MitM operations
let keyStore = {
    realKeys: {}, // username -> { keyName -> keyStr }
    fakeKeys: {}  // username -> { keyName -> { publicKey, privateKey } }
};

// --- Helpers (from frontend) ---
function log(msg, type = 'normal') {
    const div = document.createElement("div");
    div.className = "log-entry" + (type === 'system' ? ' system-msg' : '');
    const time = new Date().toLocaleTimeString();
    div.innerHTML = `<span style="opacity:0.6; font-size:0.8em">[${time}]</span> ${msg}`;
    logContainer.appendChild(div);
    logContainer.scrollTop = logContainer.scrollHeight;
}

function escapeHtml(unsafe) {
    if (!unsafe) return "";
    return unsafe
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getKeySVG(color) {
    return `<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="${color}"><path d="M280-400q-33 0-56.5-23.5T200-480q0-33 23.5-56.5T280-560q33 0 56.5 23.5T360-480q0 33-23.5 56.5T280-400Zm0 160q-100 0-170-70T40-480q0-100 70-170t170-70q67 0 121.5 33t86.5 87h352l120 120-180 180-80-60-80 60-85-60h-47q-32 54-86.5 87T280-240Zm0-80q56 0 98.5-34t56.5-86h125l58 41 82-61 71 55 75-75-40-40H435q-14-52-56.5-86T280-640q-66 0-113 47t-47 113q0 66 47 113t113 47Z"/></svg>`;
}

function getTrashSVG(color) {
    return `<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="${color}"><path d="m376-300 104-104 104 104 56-56-104-104 104-104-56-56-104 104-104-104-56 56 104 104-104 104 56 56Zm-96 180q-33 0-56.5-23.5T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520Zm-400 0v520-520Z"/></svg>`;
}

function stringToColor(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash % 360);
    const isDark = document.body.classList.contains("dark-mode");
    const lightness = isDark ? "65%" : "45%";
    return `hsl(${hue}, 70%, ${lightness})`;
}

function arrayBufferToBase64(buffer) {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary);
}

function base64ToArrayBuffer(base64) {
    const binaryString = window.atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
}

function formatLongMessage(text) {
    // For MitM, we want editable text areas, not just spans.
    // But for the "message node" display, we might use a textarea.
    return `<textarea class="content-area" style="width:100%; box-sizing:border-box; min-height:60px; resize:vertical;">${escapeHtml(text)}</textarea>`;
}

// --- Connection ---
connectBtn.addEventListener("click", () => {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
        return;
    }

    const ip = ipInput.value;
    const port = portInput.value;
    
    statusDot.className = 'status-dot connecting';
    statusText.innerText = 'Verbinde...';
    
    socket = new WebSocket(`ws://${ip}:${port}`);

    socket.onopen = () => {
        statusDot.className = 'status-dot online';
        statusText.innerText = 'Verbunden';
        statusText.style.color = "var(--success-color)";
        connectBtn.innerText = "Trennen";
        socket.send("/join_mitm");
        log("Verbunden mit Server, fordere MitM-Zugriff an...", "system");
    };

    socket.onmessage = (event) => {
        const msg = event.data;
        if (msg === "/mitm_joined") {
            log("MitM-Zugriff gewährt.", "system");
        } else if (msg === "/mitm_taken") {
            log("MitM-Zugriff verweigert (bereits belegt).", "system");
            socket.close();
        } else if (msg.startsWith("/intercepted_msg ")) {
            handleInterceptedMsg(msg);
        } else if (msg.startsWith("/intercepted_key ")) {
            handleInterceptedKey(msg);
        } else if (msg.startsWith("/intercepted_remove_key ")) {
            handleInterceptedRemoveKey(msg);
        } else {
            log("Empfangen: " + msg);
        }
    };

    socket.onclose = () => {
        statusDot.className = 'status-dot';
        statusText.innerText = 'Getrennt';
        statusText.style.color = "var(--danger-color)";
        connectBtn.innerText = "Verbinden";
        log("Getrennt.", "system");
        socket = null;
    };
});

// --- Interception Handlers ---

function handleInterceptedMsg(rawMsg) {
    // Format: /intercepted_msg sender_name | message
    const parts = rawMsg.substring(17).split(" | ");
    const sender = parts[0];
    const contentStr = parts.slice(1).join(" | ");

    let contentObj = contentStr;
    
    // Attempt to strip "Sender: " prefix if present (common in this chat system)
    // With new backend logic, this might not be needed, but good for safety.
    if (typeof contentStr === 'string' && contentStr.startsWith(sender + ": ")) {
        contentObj = contentStr.substring(sender.length + 2);
    }

    try {
        const parsed = JSON.parse(contentObj);
        if (parsed && typeof parsed === 'object') {
            contentObj = parsed;
        }
    } catch(e) {}

    const div = document.createElement("div");
    div.className = "intercepted-item";
    
    const contentId = "msg-" + Date.now() + Math.floor(Math.random() * 1000);

    div.innerHTML = `
        <div class="header">Nachricht von <strong>${escapeHtml(sender)}</strong></div>
        <div id="${contentId}" class="message-node">
            ${getMessageContent(contentObj)}
        </div>
        <div class="actions">
            <button class="drop-btn" onclick="dropItem(this)">Verwerfen</button>
        </div>
    `;
    
    interceptedContainer.appendChild(div);
    
    const rootNode = document.getElementById(contentId);
    addSendButton(rootNode, sender, contentObj);
    
    // Setup drop zone on the top-level message node
    setupDropZone(rootNode, contentObj, sender);
    
    // Auto-scroll
    interceptedContainer.scrollTop = interceptedContainer.scrollHeight;
}

function addSendButton(node, sender, content) {
    const btn = document.createElement("button");
    btn.innerText = "Diese Ebene senden";
    btn.className = "send-layer-btn";
    btn.style.marginTop = "5px";
    btn.style.fontSize = "0.8rem";
    btn.onclick = () => {
        // If there is a textarea, use its current value
        const textarea = node.querySelector("textarea");
        let finalContent = content;
        if (textarea) {
            finalContent = textarea.value;
        } else if (typeof content === 'object') {
            finalContent = JSON.stringify(content);
        }
        
        socket.send(`/mitm_forward_msg ${sender} | ${finalContent}`);
        
        // Remove the whole intercepted item
        const item = node.closest('.intercepted-item');
        if (item) item.remove();
        log(`Nachricht (Ebene) von ${sender} weitergeleitet`);
    };
    node.appendChild(btn);
}

function getMessageContent(obj) {
    if (typeof obj === 'object' && obj !== null) {
        // Handle Signed Packages
        if (obj.signature && obj.content) {
            let inner = obj.content;
            try {
                const decoded = new TextDecoder().decode(base64ToArrayBuffer(inner));
                try {
                    const parsed = JSON.parse(decoded);
                    return getMessageContent(parsed);
                } catch(e) {
                    return formatLongMessage(decoded);
                }
            } catch(e) {
                return formatLongMessage(inner);
            }
        }
        return formatLongMessage(JSON.stringify(obj));
    }
    return formatLongMessage(obj);
}

function setupDropZone(element, currentData, sender) {
    element.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.stopPropagation();
        element.classList.add("drag-over");
    });
    element.addEventListener("dragleave", (e) => {
        e.preventDefault();
        e.stopPropagation();
        element.classList.remove("drag-over");
    });
    element.addEventListener("drop", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        element.classList.remove("drag-over");
        
        try {
            const keyData = JSON.parse(e.dataTransfer.getData("application/json"));
            let result = null;
            let success = false;
            let errorMsg = "";
            let operationLabel = "";

            // Determine data to process
            let dataToProcess = currentData;
            
            const textarea = element.querySelector("textarea");
            if (textarea) {
                dataToProcess = textarea.value;
            } else if (typeof currentData === 'object') {
                 if (currentData.content && !currentData.signature) {
                     dataToProcess = base64ToArrayBuffer(currentData.content);
                 } else if (currentData.content && currentData.signature) {
                     dataToProcess = new TextEncoder().encode(JSON.stringify(currentData));
                 } else {
                     dataToProcess = currentData;
                 }
            }

            // 1. Try Decrypt
            try {
                result = await encryption.decrypt(keyData.key, dataToProcess);
                success = true;
                operationLabel = `Entschlüsselt/Verifiziert mit: <strong>${escapeHtml(keyData.label)}</strong>`;
            } catch (decryptErr) {
                // 2. Try Encrypt
                try {
                    const payload = typeof dataToProcess === 'object' ? JSON.stringify(dataToProcess) : dataToProcess;
                    const encrypted = await encryption.encrypt(keyData.key, payload);
                    result = arrayBufferToBase64(encrypted);
                    success = true;
                    operationLabel = `Verschlüsselt/Signiert mit: <strong>${escapeHtml(keyData.label)}</strong>`;
                } catch (encryptErr) {
                    errorMsg = "Vorgang fehlgeschlagen: " + decryptErr.message + " / " + encryptErr.message;
                }
            }

            const subId = "sub-" + Date.now() + Math.floor(Math.random() * 1000);
            const subDiv = document.createElement("div");
            subDiv.className = "message-node sub-message";
            subDiv.id = subId;
            
            if (success) {
                subDiv.innerHTML = `<div class="key-info">${operationLabel}</div>` + getMessageContent(result);
                subDiv.classList.add("decrypted");
                
                // Add Send Button to this new layer
                addSendButton(subDiv, sender, result);
                
                setupDropZone(subDiv, result, sender);
                
                element.appendChild(subDiv);
            } else {
                alert(errorMsg);
            }

        } catch (err) {
            console.error(err);
        }
    });
}

function handleInterceptedKey(rawMsg) {
    const parts = rawMsg.substring(17).split(" | ");
    const sender = parts[0];
    const keyName = parts[1];
    const keyStr = parts[2];

    // Store Real Key
    if (!keyStore.realKeys[sender]) keyStore.realKeys[sender] = {};
    keyStore.realKeys[sender][keyName] = keyStr;
    renderRealKeys();

    const div = document.createElement("div");
    div.className = "intercepted-item";
    div.innerHTML = `
        <div class="header">Schlüssel von <strong>${escapeHtml(sender)}</strong> (${escapeHtml(keyName)})</div>
        <textarea class="content-area">${escapeHtml(keyStr)}</textarea>
        <div class="actions">
            <button onclick="forwardKey(this, '${sender}', '${keyName}')">Weiterleiten</button>
            <button onclick="replaceKey(this, '${sender}', '${keyName}')">Mit neuem Schlüssel tauschen</button>
            <button class="drop-btn" onclick="dropItem(this)">Verwerfen</button>
        </div>
    `;
    interceptedContainer.appendChild(div);
    interceptedContainer.scrollTop = interceptedContainer.scrollHeight;
}

function handleInterceptedRemoveKey(rawMsg) {
    const parts = rawMsg.substring(24).split(" | ");
    const sender = parts[0];
    const keyName = parts[1];
    const keyStr = parts[2];

    const div = document.createElement("div");
    div.className = "intercepted-item";
    div.innerHTML = `
        <div class="header">Schlüsselentfernung von <strong>${escapeHtml(sender)}</strong> (${escapeHtml(keyName)})</div>
        <textarea class="content-area" readonly>${escapeHtml(keyStr)}</textarea>
        <div class="actions">
            <button onclick="forwardRemoveKey(this, '${sender}', '${keyName}')">Entfernung weiterleiten</button>
            <button class="drop-btn" onclick="dropItem(this)">Verwerfen</button>
        </div>
    `;
    interceptedContainer.appendChild(div);
    interceptedContainer.scrollTop = interceptedContainer.scrollHeight;
}

// --- Actions ---

window.forwardMsg = (btn, sender) => {
    const container = btn.closest('.intercepted-item');
    // Find the deepest message-node's textarea
    const textareas = container.querySelectorAll('textarea');
    const lastTextarea = textareas[textareas.length - 1];
    const content = lastTextarea.value;
    
    socket.send(`/mitm_forward_msg ${sender} | ${content}`);
    container.remove();
    log(`Nachricht von ${sender} weitergeleitet`);
};

window.forwardKey = (btn, sender, keyName) => {
    const container = btn.closest('.intercepted-item');
    const textarea = container.querySelector('.content-area');
    const keyStr = textarea.value;
    socket.send(`/mitm_forward_key ${sender} | ${keyName} | ${keyStr}`);
    container.remove();
    log(`Schlüssel von ${sender} weitergeleitet`);
};

window.replaceKey = async (btn, sender, keyName) => {
    const container = btn.closest('.intercepted-item');
    const textarea = container.querySelector('.content-area');
    
    const keyPair = await encryption.generateKeyPair();
    
    // Store Fake Key
    if (!keyStore.fakeKeys[sender]) keyStore.fakeKeys[sender] = {};
    keyStore.fakeKeys[sender][keyName] = keyPair;
    
    // Add to "My Keys" (Fake Keys) so we can drag them to decrypt
    myKeys.push({
        name: `Fake ${sender} (${keyName})`,
        publicKey: keyPair.publicKey,
        privateKey: keyPair.privateKey
    });
    renderMyKeys();

    textarea.value = keyPair.publicKey;
    log(`Schlüssel für ${sender} (${keyName}) durch neuen generierten Schlüssel ersetzt.`);
};

window.forwardRemoveKey = (btn, sender, keyName) => {
    const container = btn.closest('.intercepted-item');
    const textarea = container.querySelector('.content-area');
    const keyStr = textarea.value;
    socket.send(`/mitm_remove_key ${sender} | ${keyName} | ${keyStr}`);
    container.remove();
    log(`Schlüsselentfernung von ${sender} weitergeleitet`);
};

window.dropItem = (btn) => {
    btn.closest('.intercepted-item').remove();
    log("Element verworfen.");
};

// --- Key Management & Rendering ---

document.getElementById("gen-key-btn").addEventListener("click", async () => {
    const nameInput = document.getElementById("key-name");
    const name = nameInput.value || "MitM-Key";
    const keyPair = await encryption.generateKeyPair();
    myKeys.push({ name, ...keyPair });
    renderMyKeys();
    log(`Schlüssel generiert: ${name}`);
});

function renderMyKeys() {
    myKeysContainer.innerHTML = "";
    myKeys.forEach((pair, index) => {
        const details = document.createElement("details");
        details.style.marginBottom = "5px";
        const summary = document.createElement("summary");
        summary.textContent = pair.name;
        summary.style.cursor = "pointer";
        details.appendChild(summary);

        const list = document.createElement("div");
        list.style.padding = "5px";
        
        // Private Key
        const privDiv = document.createElement("div");
        privDiv.className = "key-item";
        privDiv.draggable = true;
        privDiv.innerHTML = `<div class="key-icon">${getKeySVG("#dc3545")}</div> <span>Privater Schlüssel</span>`;
        privDiv.addEventListener("dragstart", (e) => {
            e.dataTransfer.setData("application/json", JSON.stringify({
                type: "private_key",
                key: pair.privateKey,
                label: `Privater Schlüssel (${pair.name})`,
                color: "#dc3545"
            }));
        });
        list.appendChild(privDiv);

        // Public Key
        const pubDiv = document.createElement("div");
        pubDiv.className = "key-item";
        pubDiv.draggable = true;
        pubDiv.innerHTML = `<div class="key-icon">${getKeySVG("#28a745")}</div> <span>Öffentlicher Schlüssel</span>`;
        pubDiv.addEventListener("dragstart", (e) => {
            e.dataTransfer.setData("application/json", JSON.stringify({
                type: "public_key",
                key: pair.publicKey,
                label: `Öffentlicher Schlüssel (${pair.name})`,
                color: "#28a745"
            }));
        });
        list.appendChild(pubDiv);

        details.appendChild(list);
        myKeysContainer.appendChild(details);
    });
}

function renderRealKeys() {
    realKeysContainer.innerHTML = "";
    for (const user in keyStore.realKeys) {
        const details = document.createElement("details");
        details.style.marginBottom = "5px";
        const summary = document.createElement("summary");
        summary.textContent = user;
        summary.style.cursor = "pointer";
        details.appendChild(summary);

        const list = document.createElement("div");
        list.style.padding = "5px";

        for (const keyName in keyStore.realKeys[user]) {
            const keyStr = keyStore.realKeys[user][keyName];
            const div = document.createElement("div");
            div.className = "key-item";
            div.draggable = true;
            const color = stringToColor(user);
            div.innerHTML = `<div class="key-icon">${getKeySVG(color)}</div> <span>${escapeHtml(keyName)}</span>`;
            div.addEventListener("dragstart", (e) => {
                e.dataTransfer.setData("application/json", JSON.stringify({
                    type: "public_key",
                    key: keyStr,
                    label: `${user} (${keyName})`,
                    color: color
                }));
            });
            list.appendChild(div);
        }
        details.appendChild(list);
        realKeysContainer.appendChild(details);
    }
}

// --- Theme Toggle ---
themeToggle.addEventListener("click", () => {
    document.body.classList.toggle("dark-mode");
    const isDark = document.body.classList.contains("dark-mode");
    document.getElementById("light_icon").style.display = isDark ? "none" : "block";
    document.getElementById("dark_icon").style.display = isDark ? "block" : "none";
    localStorage.setItem("theme", isDark ? "dark" : "light");
    
    // Re-render keys to update colors (if needed)
    renderRealKeys();
});

// Theme beim Start laden
if (localStorage.getItem("theme") === "dark") {
    document.body.classList.add("dark-mode");
    document.getElementById("light_icon").style.display = "none";
    document.getElementById("dark_icon").style.display = "block";
}
