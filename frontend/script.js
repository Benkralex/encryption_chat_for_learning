// --- Elemente referenzieren ---
const MESSAGE_CHAR_LIMIT = 200;
const ipInput = document.getElementById("ip");
const portInput = document.getElementById("port");
const connectBtn = document.getElementById("connect-btn");
const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");

const outputDiv = document.getElementById("output");
const msgInput = document.getElementById("message");
const sendBtn = document.getElementById("send-btn");
const clearBtn = document.getElementById("clear-btn");

const usernameInput = document.getElementById("usernameInput");
const themeToggle = document.getElementById("themeToggle");

// Key Management Elements
const genKeyBtn = document.getElementById("gen-key-btn");
const myKeysContainer = document.getElementById("my-keys-container");
const otherKeysContainer = document.getElementById("other-keys-container");
const encryptionZone = document.getElementById("encryption-zone");
const activeEncryptionKeysContainer = document.getElementById("active-encryption-keys");

let socket = null;

// Encryption State
const encryption = new Encryption();
let myKeyPairs = []; // Array of { name, publicKey, privateKey }
let knownKeys = []; // Array of { username, keyName, keyStr }
let activeEncryptionLayers = []; // Array of { type: 'public'|'private', key: str, label: str, color: str }

// --- Hilfsfunktionen ---
function log(msg, type = 'normal') {
    const div = document.createElement("div");
    div.className = "log-entry" + (type === 'system' ? ' system-msg' : '');
    
    // Zeitstempel
    const time = new Date().toLocaleTimeString();
    div.innerHTML = `<span style="opacity:0.6; font-size:0.8em">[${time}]</span> ${msg}`;
    
    outputDiv.appendChild(div);
    outputDiv.scrollTop = outputDiv.scrollHeight; // Auto-Scroll nach unten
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

function toggleMessage(id) {
    const shortSpan = document.getElementById(id + "-short");
    const fullSpan = document.getElementById(id + "-full");
    if (shortSpan.style.display === "none") {
        shortSpan.style.display = "inline";
        fullSpan.style.display = "none";
    } else {
        shortSpan.style.display = "none";
        fullSpan.style.display = "inline";
    }
}

function formatLongMessage(text) {
    if (text.length <= MESSAGE_CHAR_LIMIT) {
        return `<span style="word-break: break-all;">${escapeHtml(text)}</span>`;
    }
    
    const shortText = text.substring(0, MESSAGE_CHAR_LIMIT);
    const id = "msg-toggle-" + Math.random().toString(36).substr(2, 9);
    
    return `
        <span id="${id}-short" style="word-break: break-all;">
            ${escapeHtml(shortText)}... <b style="cursor:pointer; color:var(--accent-color);" onclick="toggleMessage('${id}')">Mehr</b>
        </span>
        <span id="${id}-full" style="display:none; word-break: break-all;">
            ${escapeHtml(text)} <b style="cursor:pointer; color:var(--accent-color);" onclick="toggleMessage('${id}')">Weniger</b>
        </span>
    `;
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
    
    // Check for dark mode
    const isDark = document.body.classList.contains("dark-mode");
    
    // Light Mode: Saturation 70%, Lightness 45% (Darker colors for contrast against white)
    // Dark Mode: Saturation 70%, Lightness 65% (Lighter colors for contrast against dark)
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

function setUIState(state) {
    if (state === 'CONNECTING') {
        statusDot.className = 'status-dot connecting';
        statusText.innerText = 'Verbinde...';
        connectBtn.disabled = true;
        connectBtn.innerText = '...';
    } else if (state === 'OPEN') {
        statusDot.className = 'status-dot online';
        statusText.innerText = 'Online';
        connectBtn.disabled = false;
        connectBtn.innerText = 'Trennen';
        connectBtn.classList.add('connected');
        
        msgInput.disabled = false;
        sendBtn.disabled = false;
        msgInput.focus();
    } else { // CLOSED
        statusDot.className = 'status-dot';
        statusText.innerText = 'Offline';
        connectBtn.disabled = false;
        connectBtn.innerText = 'Verbinden';
        connectBtn.classList.remove('connected');
        
        msgInput.disabled = true;
        sendBtn.disabled = true;
        
        // Clear online keys on disconnect
        knownKeys = [];
        renderOtherKeys();
    }
}

// --- Key Management Logic ---
genKeyBtn.addEventListener("click", async () => {
    const keyName = prompt("Name für das neue Schlüsselpaar:", "default");
    if (!keyName) return;

    try {
        log(`Generiere Schlüsselpaar "${keyName}"...`, "system");
        const keyPair = await encryption.generateKeyPair();
        
        const newKeyEntry = {
            name: keyName,
            publicKey: keyPair.publicKey,
            privateKey: keyPair.privateKey
        };
        
        myKeyPairs.push(newKeyEntry);
        log(`Schlüsselpaar "${keyName}" generiert.`, "system");
        renderMyKeys();
        
        if (socket && socket.readyState === WebSocket.OPEN && usernameInput.value.trim()) {
            sendPublicKey(newKeyEntry);
        }
    } catch (e) {
        log("Fehler bei der Schlüsselgenerierung: " + e.message, "system");
    }
});

function sendPublicKey(keyEntry) {
    // Remove newlines from PEM for simpler parsing on server/client
    const cleanKey = keyEntry.publicKey.replace(/\n/g, '');
    socket.send(`/add_public_key ${keyEntry.name} | ${cleanKey}`);
}

function deleteKeyPair(index) {
    if (!confirm("Möchten Sie dieses Schlüsselpaar wirklich löschen?")) return;
    
    const keyEntry = myKeyPairs[index];
    const cleanKey = keyEntry.publicKey.replace(/\n/g, '');
    
    // Remove from local list
    myKeyPairs.splice(index, 1);
    renderMyKeys();
    
    // Notify server
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(`/remove_public_key ${cleanKey}`);
    }
}

function renderMyKeys() {
    myKeysContainer.innerHTML = "";
    
    myKeyPairs.forEach((pair, index) => {
        const details = document.createElement("details");
        details.style.marginBottom = "5px";
        
        const summary = document.createElement("summary");
        summary.style.cursor = "pointer";
        summary.style.padding = "5px";
        summary.style.background = "var(--container-bg)";
        summary.style.border = "1px solid var(--border-color)";
        summary.style.borderRadius = "4px";
        
        // Flex container for name and delete button
        const summaryContent = document.createElement("div");
        summaryContent.style.display = "inline-flex";
        summaryContent.style.justifyContent = "space-between";
        summaryContent.style.alignItems = "center";
        summaryContent.style.width = "calc(100% - 20px)";
        
        const nameSpan = document.createElement("span");
        nameSpan.innerText = pair.name;
        
        const deleteBtn = document.createElement("button");
        deleteBtn.style.padding = "2px";
        deleteBtn.style.background = "none";
        deleteBtn.style.border = "none";
        deleteBtn.style.cursor = "pointer";
        deleteBtn.innerHTML = getTrashSVG("var(--danger-color)");
        deleteBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            deleteKeyPair(index);
        };
        
        summaryContent.appendChild(nameSpan);
        summaryContent.appendChild(deleteBtn);
        summary.appendChild(summaryContent);
        details.appendChild(summary);

        const list = document.createElement("div");
        list.style.padding = "5px";
        list.style.display = "flex";
        list.style.flexDirection = "column";
        list.style.gap = "5px";

        // Private Key
        const privDiv = document.createElement("div");
        privDiv.className = "key-item";
        privDiv.draggable = true;
        privDiv.innerHTML = `<div class="key-icon">${getKeySVG("#dc3545")}</div> <span>Private Key</span>`;
        privDiv.addEventListener("dragstart", (e) => {
            e.dataTransfer.setData("application/json", JSON.stringify({
                type: "private_key",
                key: pair.privateKey,
                label: `Private Key (${pair.name})`,
                color: "#dc3545"
            }));
        });
        list.appendChild(privDiv);

        // Public Key
        const pubDiv = document.createElement("div");
        pubDiv.className = "key-item";
        pubDiv.draggable = true;
        pubDiv.innerHTML = `<div class="key-icon">${getKeySVG("#28a745")}</div> <span>Public Key</span>`;
        pubDiv.addEventListener("dragstart", (e) => {
            e.dataTransfer.setData("application/json", JSON.stringify({
                type: "public_key",
                username: usernameInput.value || "Ich",
                keyName: pair.name,
                key: pair.publicKey,
                label: `Public Key (${pair.name})`,
                color: "#28a745"
            }));
        });
        list.appendChild(pubDiv);

        details.appendChild(list);
        myKeysContainer.appendChild(details);
    });
}

function handlePublicKeyMessage(data) {
    // /public_key username | key_name | key_str
    const parts = data.substring(12).split(" | ");
    if (parts.length < 3) return;
    
    const username = parts[0];
    const keyName = parts[1];
    const keyStr = parts[2];

    // Don't add own key to "Other Users"
    if (username === usernameInput.value) return;

    // Avoid duplicates
    if (!knownKeys.some(k => k.username === username && k.keyName === keyName && k.keyStr === keyStr)) {
        knownKeys.push({ username, keyName, keyStr });
        renderOtherKeys();
    }
}

function renderOtherKeys() {
    otherKeysContainer.innerHTML = "";
    
    // Group by username
    const grouped = {};
    knownKeys.forEach(k => {
        if (!grouped[k.username]) grouped[k.username] = [];
        grouped[k.username].push(k);
    });

    for (const [user, keys] of Object.entries(grouped)) {
        const details = document.createElement("details");
        details.style.marginBottom = "5px";
        const summary = document.createElement("summary");
        summary.style.cursor = "pointer";
        summary.style.padding = "5px";
        summary.style.background = "var(--container-bg)";
        summary.style.border = "1px solid var(--border-color)";
        summary.style.borderRadius = "4px";
        summary.innerText = user;
        details.appendChild(summary);

        const list = document.createElement("div");
        list.style.padding = "5px";
        list.style.display = "flex";
        list.style.flexDirection = "column";
        list.style.gap = "5px";

        keys.forEach(k => {
            const div = document.createElement("div");
            div.className = "key-item";
            div.draggable = true;
            const color = stringToColor(k.username);
            div.innerHTML = `<div class="key-icon">${getKeySVG(color)}</div> <span>${escapeHtml(k.keyName)}</span>`;
            div.addEventListener("dragstart", (e) => {
                e.dataTransfer.setData("application/json", JSON.stringify({
                    type: "public_key",
                    username: k.username,
                    keyName: k.keyName,
                    key: k.keyStr,
                    label: `${k.username} (${k.keyName})`,
                    color: color
                }));
            });
            list.appendChild(div);
        });

        details.appendChild(list);
        otherKeysContainer.appendChild(details);
    }
}

// --- Drag and Drop Logic ---
encryptionZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    encryptionZone.classList.add("drag-over");
});

encryptionZone.addEventListener("dragleave", () => {
    encryptionZone.classList.remove("drag-over");
});

encryptionZone.addEventListener("drop", (e) => {
    e.preventDefault();
    encryptionZone.classList.remove("drag-over");
    
    try {
        const data = JSON.parse(e.dataTransfer.getData("application/json"));
        if (data.type === "public_key" || data.type === "private_key") {
            addEncryptionLayer(data);
        }
    } catch (err) {
        console.error("Drop error", err);
    }
});

function addEncryptionLayer(keyData) {
    activeEncryptionLayers.push(keyData);
    renderEncryptionLayers();
}

window.removeLayer = function(index) {
    activeEncryptionLayers.splice(index, 1);
    renderEncryptionLayers();
}

function renderEncryptionLayers() {
    activeEncryptionKeysContainer.innerHTML = "";
    if (activeEncryptionLayers.length === 0) {
        document.querySelector(".zone-label").style.display = "block";
    } else {
        document.querySelector(".zone-label").style.display = "none";
        activeEncryptionLayers.forEach((layer, index) => {
            const chip = document.createElement("div");
            chip.className = "recipient-chip";
            
            // Use Key SVG
            const icon = getKeySVG(layer.color || "white");
            
            chip.style.backgroundColor = "var(--container-bg)";
            chip.style.border = "1px solid var(--border-color)";
            chip.style.color = "var(--text-color)";
            
            chip.innerHTML = `<div class="key-icon" style="transform:scale(0.8)">${icon}</div> <span>${escapeHtml(layer.label)}</span> <span class="remove-btn" onclick="removeLayer(${index})">×</span>`;
            
            activeEncryptionKeysContainer.appendChild(chip);
        });
    }
}

// --- WebSocket Logik ---
function toggleConnection() {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        socket.close();
    } else {
        initWebSocket();
    }
}

function initWebSocket() {
    const ip = ipInput.value.trim() || "localhost";
    const port = portInput.value.trim() || "8765";
    const username = usernameInput.value.trim();
    if (username === "") {
        usernameInput.classList.add("error");
        return;
    } else {
        usernameInput.classList.remove("error");
    }
    
    setUIState('CONNECTING');
    log(`Versuche Verbindung zu ws://${ip}:${port}...`, 'system');

    try {
        socket = new WebSocket(`ws://${ip}:${port}`);

        socket.onopen = () => {
            log("Verbindung hergestellt.", 'system');
            setUIState('OPEN');
            socket.send(`/name ${username}`);
            // Send all my public keys
            myKeyPairs.forEach(pair => {
                sendPublicKey(pair);
            });
        };

        socket.onmessage = (event) => {
            const data = event.data;

            if (data.startsWith("/public_key_removed ")) {
                // /public_key_removed username | key_name | key_str
                const parts = data.substring(20).split(" | ");
                if (parts.length < 3) return;
                const username = parts[0];
                const keyName = parts[1];
                const keyStr = parts[2];
                
                knownKeys = knownKeys.filter(k => !(k.username === username && k.keyName === keyName && k.keyStr === keyStr));
                renderOtherKeys();
                return;
            }

            if (data.startsWith("/public_key ")) {
                handlePublicKeyMessage(data);
                return;
            }

            if (data === "/set_name_first") {
                log("Bitte setzen Sie zuerst einen Namen, bevor Sie Nachrichten senden");
                return;
            }
            if (data === "/name_taken") {
                log("Name ist nicht frei");
                return;
            }
            if (data === "/name_set") {
                log(`Name erfolgreich gesetzt auf "${escapeHtml(username)}".`, 'system');
                return;
            }

            // Check for Encrypted Message
            // We try to parse as JSON. If it fails, it's a string.
            let messageObj = data;
            try {
                const parsed = JSON.parse(data);
                if (parsed && typeof parsed === 'object') {
                    messageObj = parsed;
                }
            } catch (e) {
                // Not JSON, treat as string (potentially Base64 encrypted)
            }

            // If it's a command or special message, we already handled it above.
            // Otherwise, render as message node.
            const firstBrace = data.indexOf("{");
            // If it looks like "Sender: { ... }" (Legacy/Server broadcast format)
            // The server sends: "%name%: " + message
            // So we get "Bob: Hello" or "Bob: eyJ..." or "Bob: {...}"
            
            const colonIndex = data.indexOf(": ");
            if (colonIndex !== -1) {
                const senderName = data.substring(0, colonIndex);
                const contentStr = data.substring(colonIndex + 2);
                
                let contentObj = contentStr;
                try {
                    const parsed = JSON.parse(contentStr);
                    if (parsed && typeof parsed === 'object') {
                        contentObj = parsed;
                    }
                } catch(e) {}

                renderEncryptedMessage(senderName, contentObj);
                return;
            }

            log(escapeHtml(data));
        };

        socket.onclose = (event) => {
            log(`Verbindung getrennt (Code: ${event.code}).`, 'system');
            setUIState('CLOSED');
            socket = null;
        };

        socket.onerror = (error) => {
            log("Ein Fehler ist aufgetreten.", 'system');
            console.error("WebSocket Error:", error);
        };

    } catch (e) {
        log("Konnte WebSocket nicht initialisieren: " + e.message, 'system');
        setUIState('CLOSED');
    }
}

function renderEncryptedMessage(sender, messageObj) {
    const div = document.createElement("div");
    div.className = "log-entry";
    const time = new Date().toLocaleTimeString();
    
    const contentId = "msg-" + Date.now() + Math.floor(Math.random() * 1000);
    
    div.innerHTML = `
        <span style="opacity:0.6; font-size:0.8em">[${time}]</span> 
        <strong>${escapeHtml(sender)}:</strong> 
        <div id="${contentId}" class="message-node">
            ${getMessageContent(messageObj)}
        </div>
    `;
    
    outputDiv.appendChild(div);
    outputDiv.scrollTop = outputDiv.scrollHeight;

    setupDropZone(document.getElementById(contentId), messageObj);
}

function getMessageContent(obj) {
    if (typeof obj === 'object' && obj !== null) {
        // Handle Signed Packages (duck typing)
        if (obj.signature && obj.content) {
            // Show the content directly, hiding the signature wrapper
            let inner = obj.content;
            try {
                // Try to decode base64 content to see if it's text/json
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
    // If it's a string, it might be Base64 (Encrypted) or Plaintext.
    return formatLongMessage(obj);
}

function setupDropZone(element, currentData) {
    element.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.stopPropagation(); // Stop bubbling to parent
        element.classList.add("drag-over");
    });
    element.addEventListener("dragleave", (e) => {
        e.preventDefault();
        e.stopPropagation(); // Stop bubbling to parent
        element.classList.remove("drag-over");
    });
    element.addEventListener("drop", async (e) => {
        e.preventDefault();
        e.stopPropagation(); // Prevent bubbling to parent drop zones
        element.classList.remove("drag-over");
        
        try {
            const keyData = JSON.parse(e.dataTransfer.getData("application/json"));
            let result = null;
            let success = false;
            let errorMsg = "";
            let operationLabel = "";

            // Unified Logic: Try Decrypt first, then Encrypt
            
            let dataToProcess = currentData;
            
            // Normalize data to ArrayBuffer or String for Encryption.js
            if (typeof currentData === 'object' && currentData !== null) {
                // If it's a legacy wrapper {type: "encrypted", content: "..."}
                if (currentData.content && !currentData.signature) {
                     dataToProcess = base64ToArrayBuffer(currentData.content);
                } 
                // If it's a signed package {content: "...", signature: "..."} - treat as object (Encryption.js handles it)
                // Actually Encryption.js decrypt expects ArrayBuffer or Base64 string.
                // If we have the object, we should probably stringify it back to the "blob" format?
                // Or just pass the object? Encryption.js decrypt expects buffer/string.
                // If it's a signed object, we should probably convert it to the JSON string buffer.
                else if (currentData.content && currentData.signature) {
                    dataToProcess = new TextEncoder().encode(JSON.stringify(currentData));
                }
                else {
                    // Just an object (plaintext)
                    dataToProcess = currentData;
                }
            } else if (typeof currentData === 'string') {
                // Could be Base64 ciphertext OR Plaintext string
                // We don't know.
                dataToProcess = currentData;
            }

            // 1. Try Decrypt (Peel Layer / Verify)
            try {
                result = await encryption.decrypt(keyData.key, dataToProcess);
                success = true;
                operationLabel = `Entschlüsselt/Verifiziert mit: <strong>${escapeHtml(keyData.label || "Unbekannter Key")}</strong>`;
            } catch (decryptErr) {
                // 2. If Decrypt fails, Try Encrypt (Wrap Layer / Sign)
                try {
                    // For encryption, we want to ensure we are encrypting the *current content*
                    // If currentData is an object, stringify it.
                    const payload = typeof currentData === 'object' ? JSON.stringify(currentData) : currentData;
                    
                    const encrypted = await encryption.encrypt(keyData.key, payload);
                    result = arrayBufferToBase64(encrypted);
                    success = true;
                    operationLabel = `Verschlüsselt/Signiert mit: <strong>${escapeHtml(keyData.label || "Unbekannter Key")}</strong>`;
                } catch (encryptErr) {
                    errorMsg = "Operation fehlgeschlagen: " + decryptErr.message + " / " + encryptErr.message;
                }
            }

            // Create a sub-message
            const subId = "sub-" + Date.now() + Math.floor(Math.random() * 1000);
            const subDiv = document.createElement("div");
            subDiv.className = "message-node sub-message";
            subDiv.id = subId;
            
            if (success) {
                subDiv.innerHTML = `<div class="key-info">${operationLabel}</div>` + getMessageContent(result);
                subDiv.classList.add("decrypted");
                setupDropZone(subDiv, result);
            } else {
                subDiv.innerHTML = `<span style="color:var(--danger-color)">${escapeHtml(errorMsg)}</span>`;
            }
            
            element.appendChild(subDiv);

        } catch (err) {
            console.error(err);
        }
    });
}



async function sendMessage() {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const msg = msgInput.value;
    if (msg.trim() === "") return;

    if (activeEncryptionLayers.length > 0) {
        try {
            let payload = msg;
            // Store history for visualization: [{payload: "...", keyLabel: "..."}]
            // We start with the plaintext.
            // But wait, the user wants to see the *Encrypted* message as root, and then *Decryption* steps.
            // So we need to store the states in reverse order of generation?
            // Generation: Msg -> Enc(A) -> Enc(B).
            // Display: Enc(B) -> [Decrypted with B] -> Enc(A) -> [Decrypted with A] -> Msg.
            
            const history = []; // Will store { content: ..., label: ... }

            // Apply layers in order
            for (const layer of activeEncryptionLayers) {
                // Unified encrypt call (handles both Public Key Encrypt and Private Key Sign)
                const encrypted = await encryption.encrypt(layer.key, payload);
                // Result is ArrayBuffer, convert to Base64
                const nextPayload = arrayBufferToBase64(encrypted);
                
                // Store the transition
                // We are moving FROM payload TO nextPayload using layer.
                // In the visualization (Decryption), we move FROM nextPayload TO payload using layer.
                history.push({
                    encryptedContent: nextPayload,
                    decryptedContent: payload,
                    keyLabel: layer.label
                });
                
                payload = nextPayload;
            }
            
            // If payload is object, stringify. If string, send as is.
            const finalMsg = typeof payload === 'object' ? JSON.stringify(payload) : payload;
            socket.send(finalMsg);
            
            // Show cleartext to self in log
            const div = document.createElement("div");
            div.className = "log-entry";
            const time = new Date().toLocaleTimeString();
            
            // Create the root message node (The final encrypted blob)
            const contentId = "msg-sent-" + Date.now();
            
            div.innerHTML = `<span style="opacity:0.6; font-size:0.8em">[${time}]</span> Du: 
                <div id="${contentId}" class="message-node">
                    ${getMessageContent(payload)}
                </div>`;
            
            outputDiv.appendChild(div);
            outputDiv.scrollTop = outputDiv.scrollHeight;
            
            // Setup drop zone for the root
            const rootEl = document.getElementById(contentId);
            setupDropZone(rootEl, payload);

            // Now recursively append the history to simulate "Decryption Steps"
            // We iterate backwards through history?
            // No, the history array is [Step 1, Step 2].
            // Step 1: Msg -> Enc(A).
            // Step 2: Enc(A) -> Enc(B).
            // Final Payload is Enc(B).
            // We want to show: Enc(B) -> Enc(A) -> Msg.
            // So we start with the last step (Step 2), which connects Enc(B) to Enc(A).
            
            let currentParent = rootEl;
            
            // Iterate in reverse order
            for (let i = history.length - 1; i >= 0; i--) {
                const step = history[i];
                
                const subId = "sub-sent-" + i + "-" + Date.now();
                const subDiv = document.createElement("div");
                subDiv.className = "message-node sub-message decrypted"; // Add decrypted class for green border
                subDiv.id = subId;
                
                const label = `Entschlüsselt/Verifiziert mit: <strong>${escapeHtml(step.keyLabel)}</strong> (Automatisch angezeigt)`;
                subDiv.innerHTML = `<div class="key-info">${label}</div>` + getMessageContent(step.decryptedContent);
                
                currentParent.appendChild(subDiv);
                
                // Setup drop zone for this new layer too
                setupDropZone(subDiv, step.decryptedContent);
                
                // This subDiv becomes the parent for the next step
                currentParent = subDiv;
            }

            msgInput.value = "";
        } catch (e) {
            log("Fehler beim Verschlüsseln: " + e.message, "system");
            console.error(e);
        }
    } else {
        socket.send(msg);
        log("Du: " + escapeHtml(msg));
        msgInput.value = "";
    }
}

// --- Event Listeners ---
connectBtn.addEventListener("click", toggleConnection);

clearBtn.innerHTML = getTrashSVG("var(--text-color)");
clearBtn.addEventListener("click", () => {
    outputDiv.innerHTML = "";
});

sendBtn.addEventListener("click", sendMessage);
msgInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") sendMessage();
});

usernameInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") connectBtn.click();
});

usernameInput.addEventListener("input", () => {
    if (usernameInput.value.trim() !== "") {
        usernameInput.classList.remove("error");
    } else {
        usernameInput.classList.add("error");
    }
});

// Theme Switcher
themeToggle.addEventListener("click", () => {
    document.body.classList.toggle("dark-mode");
    const isDark = document.body.classList.contains("dark-mode");
    document.getElementById("light_icon").style.display = isDark ? "none" : "inline";
    document.getElementById("dark_icon").style.display = isDark ? "inline" : "none";
    localStorage.setItem("theme", isDark ? "dark" : "light");
    
    // Re-render keys to update colors
    renderOtherKeys();
});

// Theme beim Start laden
if (localStorage.getItem("theme") === "dark") {
    document.body.classList.add("dark-mode");
    document.getElementById("light_icon").style.display = "none";
    document.getElementById("dark_icon").style.display = "inline";
}