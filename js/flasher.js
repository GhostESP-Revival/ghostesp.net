document.addEventListener('DOMContentLoaded', () => {
    window.addEventListener("dragover", (event) => {
        if (!event.target.closest('.flasher-file-drop')) return;
        event.preventDefault();
    }, false);

    window.addEventListener("drop", (event) => {
        if (!event.target.closest('.flasher-file-drop')) event.preventDefault();
    }, false);

    const checkEsptoolLoaded = () => {
        if (window.esptoolJS) {
            initializeFlasher();
        } else {
            setTimeout(checkEsptoolLoaded, 100);
        }
    };
    checkEsptoolLoaded();

    function updateStatusIndicator(status, message, details) {
        const el = document.getElementById('globalStatus');
        if (!el) return;
        const troubleshooting = document.getElementById('flasher-troubleshooting');
        if (troubleshooting) {
            troubleshooting.hidden = status !== 'error';
            troubleshooting.open = status === 'error';
        }
        let iconClass = 'bi-cpu';
        switch (status) {
            case 'flashing': iconClass = 'bi-lightning-charge'; break;
            case 'success': iconClass = 'bi-check-circle-fill'; break;
            case 'error': iconClass = 'bi-exclamation-triangle-fill'; break;
            case 'disconnected': iconClass = 'bi-x-circle'; break;
        }
        el.className = `flasher-global-status flasher-status-${status}`;
        el.innerHTML = `<i class="bi ${iconClass}"></i> <span>${message}</span>${details ? `<small class="d-block text-muted">${details}</small>` : ''}`;
    }

    function initializeFlasher() {
        function getElementById(id, options = {}) {
            const element = document.getElementById(id);
            if (!element && !options.optional) {
                console.error(`Element with ID '${id}' not found in the DOM`);
            }
            return element;
        }

        // Chipinfo parsing regex patterns
        const chipInfoRegex = {
            CHIP_FIRMWARE:   /Firmware:\s*([^\n]+)/,
            CHIP_GIT_COMMIT: /Git Commit:\s*([^\n]+)/,
            CHIP_MODEL:      /Model:\s*([^\n]+)/,
            CHIP_REVISION:   /Revision:\s*v?(\d+(?:\.\d+)+)/,
            CHIP_CORES:      /CPU Cores:\s*(\d+)/,
            CHIP_FEATURES:   /Features:\s*([^\n]+)/,
            CHIP_FREE_HEAP:  /Free Heap:\s*(\d+)/,
            CHIP_MIN_HEAP:   /Min Free Heap:\s*(\d+)/,
            CHIP_IDF:        /IDF Version:\s*([^\n]+)/,
            CHIP_BUILD_TEMPLATE: /Build Config:\s*([^\n]+)/i,
            CHIP_BUILD_CFG:  /Build Config:\s*([^\n]+)/,
            CHIP_SCREEN:     /Screen:\s*([^\n]+)/,
            CHIP_SCREEN_W:   /Width:\s*(\d+)/,
            CHIP_SCREEN_H:   /Height:\s*(\d+)/,
            CHIP_SCREEN_TYPE:/Screen Type:\s*([^\n]+)/
        };

        function parseChipInfo(text) {
            let parseText = text;
            const startIdx = text.indexOf('[CHIPINFO_START]');
            const endIdx = text.indexOf('[CHIPINFO_END]');
            if (startIdx !== -1 && endIdx !== -1) {
                parseText = text.substring(startIdx, endIdx);
            }
            const info = {};
            for (const [key, regex] of Object.entries(chipInfoRegex)) {
                const match = parseText.match(regex);
                if (match) {
                    info[key] = match[1].trim();
                }
            }

            if (!info.CHIP_BUILD_TEMPLATE && info.CHIP_BUILD_CFG) {
                info.CHIP_BUILD_TEMPLATE = info.CHIP_BUILD_CFG;
            }
            return info;
        }

        function normalizeChipModelForCompare(model) {
            const inferred = inferDeviceFromChipModel(model);
            if (inferred) return inferred.toUpperCase();
            return (model || '').toUpperCase().replace(/\s*\(.*?\)\s*/g, '').replace(/[^A-Z0-9]/g, '');
        }

        function chipModelsMismatch(selectedModel, detectedModel) {
            if (!selectedModel || !detectedModel) return false;
            return normalizeChipModelForCompare(selectedModel) !== normalizeChipModelForCompare(detectedModel);
        }

        function escapeHtml(value) {
            return String(value).replace(/[&<>"]/g, char => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;'
            }[char]));
        }

        function checkChipMismatch(detectedModel) {
            if (!selectedDevice || !detectedModel || !chipMismatchWarningElem) return false;
            const mismatched = chipModelsMismatch(selectedDevice, detectedModel);
            if (mismatched) {
                chipMismatchWarningElem.style.display = 'inline-flex';
                espLoaderTerminal.writeLine(`WARNING: Chip mismatch! Selected ${selectedDevice} but detected ${detectedModel}`);
            } else {
                chipMismatchWarningElem.style.display = 'none';
            }
            return mismatched;
        }

        function showChipMismatchPopup(selectedModel, detectedModel) {
            const message = `You selected ${selectedModel}, but the connected chip reports ${detectedModel}. Flashing the wrong build can fail or leave the board unbootable.`;
            const safeMessage = escapeHtml(message);
            const safeDetected = escapeHtml(detectedModel);
            if (!window.bootstrap?.Modal) {
                if (window.confirm(`${message}\n\nSwitch selection to the detected chip (${detectedModel})?`)) return Promise.resolve('switch');
                if (window.confirm('Continue anyway?')) return Promise.resolve('continue');
                return Promise.resolve('stay');
            }

            return new Promise(resolve => {
                const existing = document.getElementById('chipMismatchModal');
                if (existing) existing.remove();

                document.body.insertAdjacentHTML('beforeend', `
                    <div class="modal fade" id="chipMismatchModal" tabindex="-1" aria-hidden="true">
                        <div class="modal-dialog modal-dialog-centered">
                            <div class="modal-content">
                                <div class="modal-header">
                                    <h5 class="modal-title">Chip Mismatch Detected</h5>
                                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                                </div>
                                <div class="modal-body">
                                    <p>${safeMessage}</p>
                                </div>
                                <div class="modal-footer">
                                    <button type="button" class="flasher-btn flasher-btn-secondary" data-mismatch-action="stay">Stay Here</button>
                                    <button type="button" class="flasher-btn flasher-btn-secondary" data-mismatch-action="continue">Continue Anyway</button>
                                    <button type="button" class="flasher-btn flasher-btn-primary" data-mismatch-action="switch">Use Detected: ${safeDetected}</button>
                                </div>
                            </div>
                        </div>
                    </div>
                `);

                const modalEl = document.getElementById('chipMismatchModal');
                const modal = new bootstrap.Modal(modalEl);
                let resolved = false;
                const finish = (result) => {
                    if (resolved) return;
                    resolved = true;
                    modal.hide();
                    resolve(result);
                };

                modalEl.querySelector('[data-mismatch-action="stay"]').addEventListener('click', () => finish('stay'));
                modalEl.querySelector('[data-mismatch-action="continue"]').addEventListener('click', () => finish('continue'));
                modalEl.querySelector('[data-mismatch-action="switch"]').addEventListener('click', () => finish('switch'));
                modalEl.addEventListener('hidden.bs.modal', () => {
                    if (!resolved) resolve('stay');
                    modalEl.remove();
                });
                modal.show();
            });
        }

        async function applyDetectedChipSelection(detectedModel) {
            selectedDevice = detectedModel;
            selectedBrand = null;
            selectedSide = selectedDevice;
            selectedFirmwareAssetName = null;
            selectedFirmwareDisplayName = null;

            // Sync visible selection state with the detected chip
            document.querySelectorAll('.flasher-device-card').forEach(card => {
                const matches = card.dataset.device && normalizeChipModelForCompare(card.dataset.device) === normalizeChipModelForCompare(detectedModel);
                card.classList.toggle('selected', !!matches && !card.classList.contains('brand-card'));
            });
            const deviceNameSpan = document.getElementById('selectedDeviceName');
            if (deviceNameSpan) deviceNameSpan.textContent = `(${detectedModel})`;

            if (chipMismatchWarningElem) chipMismatchWarningElem.style.display = 'none';
            updateDefaultAddresses();
            updateConnectButtonLabel();
            updatePlatformHint();
            setContinueToStep2Blocked(!connected);

            if (selectedFirmwareMethod === 'download' && connected) {
                try {
                    await populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand);
                } catch (err) {
                    console.error('Error repopulating firmware after chip auto-switch:', err);
                }
            }
        }

        function displayChipInfo(info) {
            const insights = getElementById('deviceInsights');
            const panel = getElementById('chipInfoPanel');
            const statsContainer = getElementById('chipStats');
            const screenDisplay = getElementById('screenDisplay');
            const screenMeta = getElementById('screenMeta');

            if (!panel || !statsContainer) return;

            // Build chip stats
            const stats = [];
            
            if (info.CHIP_FIRMWARE) {
                stats.push({ label: 'Firmware', value: info.CHIP_FIRMWARE, highlight: true });
            }
            if (info.CHIP_MODEL) {
                stats.push({ label: 'Model', value: info.CHIP_MODEL, highlight: true });
            }
            if (info.CHIP_REVISION) {
                stats.push({ label: 'Revision', value: `v${info.CHIP_REVISION}` });
            }
            if (info.CHIP_CORES) {
                stats.push({ label: 'Cores', value: info.CHIP_CORES });
            }
            if (info.CHIP_FEATURES) {
                stats.push({ label: 'Features', value: info.CHIP_FEATURES });
            }
            if (info.CHIP_FREE_HEAP) {
                const heapKB = (parseInt(info.CHIP_FREE_HEAP) / 1024).toFixed(1);
                stats.push({ label: 'Free Heap', value: `${heapKB} KB`, highlight: true });
            }
            if (info.CHIP_IDF) {
                stats.push({ label: 'IDF', value: info.CHIP_IDF });
            }
            if (info.CHIP_BUILD_TEMPLATE) {
                stats.push({ label: 'Build', value: info.CHIP_BUILD_TEMPLATE, highlight: true });
            } else if (info.CHIP_BUILD_CFG) {
                stats.push({ label: 'Build', value: info.CHIP_BUILD_CFG });
            }
            if (info.CHIP_GIT_COMMIT) {
                stats.push({ label: 'Git', value: info.CHIP_GIT_COMMIT });
            }

            if (stats.length > 0) {
                statsContainer.innerHTML = stats.map(stat => `
                    <div class="flasher-chip-stat">
                        <div class="flasher-chip-stat-label">${escapeHtml(stat.label)}</div>
                        <div class="flasher-chip-stat-value ${stat.highlight ? 'highlight' : ''}">${escapeHtml(stat.value)}</div>
                    </div>
                `).join('');
                panel.classList.add('visible');
                if (insights) insights.classList.add('visible');
            }

            if (info.CHIP_BUILD_TEMPLATE) {
                detectedBuildTemplate = info.CHIP_BUILD_TEMPLATE;
                applyBuildTemplateMatch();
            }

            const inferredDevice = inferDeviceFromChipModel(info.CHIP_MODEL);
            if (inferredDevice && deviceOptions[inferredDevice]) {
                selectedDevice = inferredDevice;
                selectedSide = selectedBrand ? `${selectedBrand} (${selectedDevice})` : selectedDevice;
                updateDefaultAddresses();
                document.querySelectorAll('.flasher-device-card').forEach(card => {
                    card.classList.toggle('selected', card.dataset.device === inferredDevice && !card.dataset.brand);
                });
                setContinueToStep2Blocked(false);
            }

            // Handle screen display
            const hasScreen = !!(info.CHIP_SCREEN || info.CHIP_SCREEN_TYPE);

            if (hasScreen) {
                const metaItems = [];
                if (info.CHIP_SCREEN_TYPE) {
                    metaItems.push(`Type: <span>${escapeHtml(info.CHIP_SCREEN_TYPE)}</span>`);
                }
                if (info.CHIP_SCREEN_W && info.CHIP_SCREEN_H) {
                    metaItems.push(`Resolution: <span>${escapeHtml(info.CHIP_SCREEN_W)}x${escapeHtml(info.CHIP_SCREEN_H)}</span>`);
                }
                
                if (screenMeta) {
                    screenMeta.innerHTML = metaItems.map(item => 
                        `<div class="flasher-screen-meta-item">${item}</div>`
                    ).join('');
                }
                
                if (screenDisplay) {
                    screenDisplay.classList.add('visible');
                }
            } else {
                if (screenDisplay) {
                    screenDisplay.classList.remove('visible');
                }
            }
            deviceHasMirrorCapableDisplay = hasScreen ? true : false;
            if (flasherMirrorInstance) {
                flasherMirrorInstance.hasDisplay = deviceHasMirrorCapableDisplay;
            }
            if (insights) {
                insights.classList.toggle('no-screen', !hasScreen);
            }
        }

        function clearChipInfoDisplay() {
            const panel = getElementById('chipInfoPanel');
            const insights = getElementById('deviceInsights');
            const screenDisplay = getElementById('screenDisplay');
            if (panel) panel.classList.remove('visible');
            if (screenDisplay) screenDisplay.classList.remove('visible');
            if (insights) {
                insights.classList.remove('visible');
                insights.classList.remove('no-screen');
            }
            deviceHasMirrorCapableDisplay = null;
        }

        let flasherMirrorInstance = null;
        let deviceHasMirrorCapableDisplay = null;

        async function initFlasherMirror() {
            const mirrorRoot = getElementById('mirrorRoot');
            const screenDisplay = getElementById('screenDisplay');
            const insights = getElementById('deviceInsights');
            if (!mirrorRoot || !screenDisplay) return;

            // Skip mirror for devices without a frame-capable display
            if (deviceHasMirrorCapableDisplay === false) {
                espLoaderTerminal.writeLine("Device has status OLED only — screen mirroring skipped");
                return;
            }

            // Create compact mirror UI with hidden controls for SerialMirror compatibility
            mirrorRoot.innerHTML = `
                <div class="mirror-compact-container">
                    <div class="mirror-display-wrapper mirror-compact-display">
                        <canvas id="mirrorDisplay" width="320" height="240"></canvas>
                        <div class="mirror-overlay" id="mirrorOverlay">Disconnected</div>
                    </div>
                    <!-- Hidden elements SerialMirror expects -->
                    <div style="display:none">
                        <span id="mirrorResolution">320\u00d7240</span>
                        <span id="mirrorFps">0</span>
                        <span id="mirrorFrameCount">0</span>
                        <span id="mirrorBaudRate">115200</span>
                        <div class="mirror-status-dot" id="mirrorStatusDot"></div>
                        <button id="mirrorConnectBtn"></button>
                        <button id="mirrorDisconnectBtn"></button>
                        <button id="mirrorSwapBtn"></button>
                        <button id="mirrorScreenshotBtn"></button>
                        <button id="mirrorScaleDown"></button>
                        <button id="mirrorScaleUp"></button>
                        <span id="mirrorScaleValue">1x</span>
                        <select id="mirrorBaudSelect"><option value="115200">115200</option></select>
                        <div id="mirror8BitNote"></div>
                    </div>
                </div>
            `;

            // Try to use serial-mirror.js if available
            if (typeof SerialMirror === 'function') {
                try {
                    flasherMirrorInstance = new SerialMirror(mirrorRoot);
                    if (normalSerialPort && flasherMirrorInstance) {
                        flasherMirrorInstance.port = normalSerialPort;
                        flasherMirrorInstance.writer = normalSerialPort.writable.getWriter();
                        flasherMirrorInstance.reader = normalSerialPort.readable.getReader();
                        flasherMirrorInstance.connected = true;
                        flasherMirrorInstance.running = true;
                        flasherMirrorInstance.updateConnectionUI();
                        flasherMirrorInstance.updateBaudDisplay(115200);
                        await flasherMirrorInstance.sendCommand('mirror on');
                        flasherMirrorInstance.readLoop();
                    }
                    screenDisplay.classList.add('visible');
                    if (insights) insights.classList.add('visible');
                    espLoaderTerminal.writeLine("Screen mirror initialized");
                } catch (e) {
                    espLoaderTerminal.writeLine(`Screen mirror init error: ${e.message}`);
                }
            } else {
                espLoaderTerminal.writeLine("Screen mirror library not loaded");
            }
        }

        async function stopFlasherMirror() {
            if (!flasherMirrorInstance) return;

            try {
                flasherMirrorInstance.running = false;
                try { await flasherMirrorInstance.sendCommand('mirror off'); } catch (_) { }
                if (flasherMirrorInstance.reader) {
                    try { await flasherMirrorInstance.reader.cancel(); } catch (_) { }
                    try { flasherMirrorInstance.reader.releaseLock(); } catch (_) { }
                    flasherMirrorInstance.reader = null;
                }
                if (flasherMirrorInstance.writer) {
                    try { flasherMirrorInstance.writer.releaseLock(); } catch (_) { }
                    flasherMirrorInstance.writer = null;
                }
                if (flasherMirrorInstance.resizeObserver) {
                    flasherMirrorInstance.resizeObserver.disconnect();
                    flasherMirrorInstance.resizeObserver = null;
                }
                if (flasherMirrorInstance.fpsInterval) {
                    clearInterval(flasherMirrorInstance.fpsInterval);
                    flasherMirrorInstance.fpsInterval = null;
                }
            } finally {
                flasherMirrorInstance = null;
            }
        }

        const continueToStep2Btn = getElementById('continueToStep2');
        const backToStep1Btn = getElementById('backToStep1');
        const continueToStep3Btn = getElementById('continueToStep3');
        const backToStep2Btn = getElementById('backToStep2');
        const startOverBtn = getElementById('startOver');
        let connectBtn = getElementById('connectBtn');
        let disconnectBtn = getElementById('disconnectBtn');
        let flashBtn = getElementById('flashBtn');
        let eraseBtn = getElementById('eraseBtn');
        let resetBtn = getElementById('resetBtn');
        const terminalElem = getElementById('terminal');
        const terminalToggleBtn = getElementById('terminalToggle');
        const chipInfoElem = getElementById('chipInfo');
        const detectedChipInfoElem = getElementById('detectedChipInfo', { optional: true });
        const detectedChipModelElem = getElementById('detectedChipModel', { optional: true });
        const chipMismatchWarningElem = getElementById('chipMismatchWarning');
        const flashProgressElem = getElementById('flashProgress');
        const flashSummaryElem = getElementById('flashSummary');
        const flashETAElem = getElementById('flashETA');
        const globalStatusElem = getElementById('globalStatus');
        const choiceDownloadCard = getElementById('choiceDownload');
        const choiceManualCard = getElementById('choiceManual');
        const downloadOptionsContainer = getElementById('downloadOptionsContainer');
        const manualUploadContainer = getElementById('manualUploadContainer');
        
        const releaseToggle = getElementById('releaseToggle');
        const ghostEspVariantSelect = getElementById('ghostEspVariantSelect');
        const ghostEspStatusElem = getElementById('ghostEspStatus');
        const baudrateSelect = getElementById('baudrate');
        const flashModeSelect = getElementById('flashMode');
        const flashFreqSelect = getElementById('flashFreq');
        const flashSizeSelect = getElementById('flashSize');
        const resetMethodSelect = getElementById('resetMethod');
        const eraseAllCheckbox = getElementById('eraseAll');
        const binaryTypeButtons = document.querySelectorAll('[data-binary]');

        const step3Pairs = [
            ['flashMode', 'flashMode3'],
            ['flashFreq', 'flashFreq3'],
            ['flashSize', 'flashSize3'],
            ['baudrate', 'baudrate3'],
            ['resetMethod', 'resetMethod3'],
        ];
        step3Pairs.forEach(([s2, s3]) => {
            const el2 = getElementById(s2);
            const el3 = getElementById(s3);
            if (el2 && el3) {
                el3.value = el2.value;
                el2.addEventListener('change', () => {
                    el3.value = el2.value;
                    updateFlashSummary();
                });
                el3.addEventListener('change', () => {
                    el2.value = el3.value;
                    updateFlashSummary();
                });
            }
        });
        const eraseAll3 = getElementById('eraseAll3');
        if (eraseAllCheckbox && eraseAll3) {
            eraseAll3.checked = eraseAllCheckbox.checked;
            eraseAllCheckbox.addEventListener('change', () => {
                eraseAll3.checked = eraseAllCheckbox.checked;
                updateFlashSummary();
            });
            eraseAll3.addEventListener('change', () => {
                eraseAllCheckbox.checked = eraseAll3.checked;
                updateFlashSummary();
            });
        }
        const appFirmwareSection = getElementById('appFirmware');
        const bootloaderFirmwareSection = getElementById('bootloaderFirmware');
        const partitionFirmwareSection = getElementById('partitionFirmware');
        const appFileInput = getElementById('appFile');
        const bootloaderFileInput = getElementById('bootloaderFile');
        const partitionFileInput = getElementById('partitionFile');
        const appFileInfoElem = getElementById('appFileInfo');
        const bootloaderFileInfoElem = getElementById('bootloaderFileInfo');
        const partitionFileInfoElem = getElementById('partitionFileInfo');
        const appAddressInput = getElementById('appAddress');
        const bootloaderAddressInput = getElementById('bootloaderAddress');
        const partitionAddressInput = getElementById('partitionAddress');

        let espLoader = null;
        let transport = null;
        let normalSerialPort = null;
        let normalSerialReader = null;
        let normalSerialWriter = null;
        let connected = false;
        let chipType = '';
        let lastDetectedChipModel = '';
        let selectedDevice = null;
        let selectedBrand = null;
        let selectedSide = '';
        let currentStep = 1;
        let extractedGhostEspFiles = null;
        let selectedFirmwareMethod = null;
        let ghostEspReleaseType = 'stable';
        let selectedConnectionMode = null;
        let selectedDeviceMethod = 'brand';
        let inBootloaderMode = false;
        let activeBootloaderBaudrate = null;
        let detectedBuildTemplate = null;
        let selectedFirmwareAssetName = null;
        let selectedFirmwareDisplayName = null;
        
        let ghostEspStableReleases = null;
        let ghostEspPrereleases = null;
        let ghostEspPopulateRequestId = 0;

        if (appFileInfoElem) appFileInfoElem.textContent = 'No file selected';
        if (bootloaderFileInfoElem) bootloaderFileInfoElem.textContent = 'No file selected';
        if (partitionFileInfoElem) partitionFileInfoElem.textContent = 'No file selected';

        const brandDeviceMap = {
            "GhostLinkP1": [
                { name: "GhostLink P1 Core", chip: "ESP32-S3", firmware: "GhostLink_P1_Core.zip", flashSize: "16MB" },
                { name: "GhostLink P1 Peer", chip: "ESP32-C3", firmware: "GhostLink_P1_Peer.zip", flashSize: "4MB" }
            ],
            "TheWiredHatters": [
                { name: "Banshee C5", chip: "ESP32-C5", firmware: "Banshee_C5.zip", flashSize: "8MB" },
                { name: "Banshee S3", chip: "ESP32-S3", firmware: "Banshee_S3.zip" },
                { name: "Banshee Lite C5", chip: "ESP32-C5", firmware: "Banshee_Lite_C5.zip", flashSize: "8MB" },
                { name: "Banshee Lite S3", chip: "ESP32-S3", firmware: "Banshee_Lite_S3.zip", flashSize: "8MB" },
                { name: "GhostCam", chip: "ESP32-S3", firmware: "GhostCam.zip", flashSize: "8MB" },
                { name: "Sputnik_SCR", chip: "ESP32-C5", firmware: "Sputnik_SCR.zip", flashSize: "8MB" },
                { name: "FlipperHub Rocket", chip: "ESP32", firmware: "esp32-generic.zip", image: "images/flasher/flipperhub-rocket.webp" },
                { name: "Marauder V4 / FlipperHub", chip: "ESP32", firmware: "MarauderV4_FlipperHub.zip" }
            ],
            "RabbitLabs": [
                { name: "GhostBoard", chip: "ESP32-C6", firmware: "ghostboard.zip" },
                { name: "Minion", chip: "ESP32", firmware: "RabbitLabs_Minion.zip" },
                { name: "Poltergeist", chip: "ESP32-C5", firmware: "Poltergeist.zip" },
                { name: "Phantom", chip: "ESP32", firmware: "CYD2USB2.4Inch.zip", image: "images/pham-600x800.jpg" }
            ],
            "Elecrow": [
                { name: "CrowPanel 1.28-inch Rotary", chip: "ESP32-S3", firmware: "CrowPanel_1.28inch_Rotary.zip", flashSize: "16MB" },
                { name: "CrowPanel 5.79-inch E-paper", chip: "ESP32-S3", firmware: "CrowPanel_5.79_Epaper.zip", flashSize: "8MB" },
                { name: "CrowPanel 4.2-inch E-paper", chip: "ESP32-S3", firmware: "CrowPanel_4.2_Epaper.zip", flashSize: "8MB" },
                { name: "CrowPanel Advanced P4 5-inch", chip: "ESP32-P4", firmware: "CrowPanel_Advanced_P4_5inch.zip", flashSize: "16MB" },
                { name: "CrowPanel Advanced P4 7/9/10.1-inch (v1.2+)", chip: "ESP32-P4", firmware: "CrowPanel_Advanced_P4_7_9_10.1inch.zip", flashSize: "16MB" },
                { name: "CrowPanel Advanced P4 7/9/10.1-inch (v1.1)", chip: "ESP32-P4", firmware: "CrowPanel_Advanced_P4_7_9_10.1inch_v1.1.zip", flashSize: "16MB" },
                { name: "CrowPanel Advance 7-inch S3", chip: "ESP32-S3", firmware: "CrowPanel_Advance_7inch.zip", flashSize: "16MB" },
                { name: "CrowPanel Advance 5-inch S3", chip: "ESP32-S3", firmware: "CrowPanel_Advance_5.zip", flashSize: "16MB" },
                { name: "CrowPanel Advance 4.3-inch S3", chip: "ESP32-S3", firmware: "CrowPanel_Advance_43.zip", flashSize: "16MB" },
                { name: "CrowPanel Advance 3.5-inch S3", chip: "ESP32-S3", firmware: "CrowPanel_Advance_35.zip", flashSize: "16MB" },
                { name: "CrowPanel Advance 2.8-inch S3", chip: "ESP32-S3", firmware: "CrowPanel_Advance_28.zip", flashSize: "16MB" },
                { name: "CrowPanel Advance 2.4-inch S3", chip: "ESP32-S3", firmware: "CrowPanel_Advance_24.zip", flashSize: "16MB" }
            ],
            "Generic": [
                { name: "Generic ESP32", chip: "ESP32", firmware: "esp32-generic.zip" },
                { name: "Generic ESP32-S2", chip: "ESP32-S2", firmware: "esp32s2-generic.zip" },
                { name: "Generic ESP32-S3", chip: "ESP32-S3", firmware: "esp32s3-generic.zip" },
                { name: "Generic ESP32-C3", chip: "ESP32-C3", firmware: "esp32c3-generic.zip" },
                { name: "Generic ESP32-C6", chip: "ESP32-C6", firmware: "esp32c6-generic.zip" },
                { name: "Generic ESP32-C5", chip: "ESP32-C5", firmware: "esp32c5-generic-v01.zip" }
            ],
            "M5Stack": [
                { name: "Cardputer", chip: "ESP32-S3", firmware: "ESP32-S3-Cardputer.zip" },
                { name: "Cardputer ADV", chip: "ESP32-S3", firmware: "CardputerADV.zip" },
                { name: "CoreS3-SE", chip: "ESP32-S3", firmware: "M5Stack_CoreS3-SE.zip", flashSize: "16MB" },
                { name: "AtomS3R", chip: "ESP32-S3", firmware: "M5Stack_AtomS3R.zip", flashSize: "8MB" }
            ],
            "CYD": [
                { name: "CYD2USB", chip: "ESP32", firmware: "CYD2USB.zip" },
                { name: "CYD MicroUSB", chip: "ESP32", firmware: "CYDMicroUSB.zip" },
                { name: "CYD Dual USB", chip: "ESP32", firmware: "CYDDualUSB.zip" },
                { name: "CYD 2.4 Inch USB", chip: "ESP32", firmware: "CYD2USB2.4Inch.zip" },
                { name: "CYD 2.4 Inch USB-C", chip: "ESP32", firmware: "CYD2USB2.4Inch_C.zip" },
                { name: "NM-CYD-C5", chip: "ESP32-C5", firmware: "NM-CYD-C5.zip" },
                { name: "CYD2432S028R", chip: "ESP32", firmware: "CYD2432S028R.zip" }
            ],
            "LilyGo": [
                { name: "T-Deck", chip: "ESP32-S3", firmware: "LilyGo-T-Deck.zip" },
                { name: "TEmbedC1101", chip: "ESP32-S3", firmware: "LilyGo-TEmbedC1101.zip" },
                { name: "T-Dongle S3", chip: "ESP32-S3", firmware: "LilyGo-TDongleS3.zip" },
                { name: "T-Dongle C5", chip: "ESP32-C5", firmware: "LilyGo-TDongleC5.zip" },
                { name: "S3 T-Watch 2020", chip: "ESP32-S3", firmware: "LilyGo-S3TWatch-2020.zip" },
                { name: "TDisplay S3 Touch", chip: "ESP32-S3", firmware: "LilyGo-TDisplayS3-Touch.zip" }
            ],
            "Awok": [
                { name: "Awok Mini", chip: "ESP32-S2", firmware: "AwokMini.zip" },
                { name: "Awok Dual", chip: "ESP32", firmware: "MarauderV6_AwokDual.zip" },
                { name: "Awok V5", chip: "ESP32-S2", firmware: "esp32v5_awok.zip" }
            ],
            "Heltec": [
                { name: "Heltec V3", chip: "ESP32-S3", firmware: "HeltecV3.zip" }
            ],
            "Waveshare": [
                { name: "Waveshare 7\" LCD", chip: "ESP32-S3", firmware: "Waveshare_LCD.zip" },
                { name: "Waveshare C5 3.5", chip: "ESP32-C5", firmware: "Waveshare_C5_35.zip", flashSize: "8MB" }
            ],
            "JCMK": [
                { name: "DevBoard Pro", chip: "ESP32", firmware: "JCMK_DevBoardPro.zip" },
                { name: "Flipper Dev-Board w/ JCMK GPS", chip: "ESP32-S2", firmware: "Flipper_JCMK_GPS.zip" },
                { name: "Marauder V4", chip: "ESP32", firmware: "MarauderV4_FlipperHub.zip" },
                { name: "Marauder V8", chip: "ESP32-C5", firmware: "MarauderV8.zip", flashSize: "8MB" },
                { name: "Marauder Pancake", chip: "ESP32-C5", firmware: "MarauderPancake.zip", flashSize: "8MB" }
            ],
            "Seeed": [
                { name: "XIAO S3 Sense", chip: "ESP32-S3", firmware: "XIAO_S3_Sense.zip" },
                { name: "XIAO C5", chip: "ESP32-C5", firmware: "XIAO_C5.zip", flashSize: "8MB" },
                { name: "XIAO S3", chip: "ESP32-S3", firmware: "XIAO_S3.zip" },
                { name: "XIAO ESP32S3 Wio-SX1262", chip: "ESP32-S3", firmware: "XIAO_S3_WIO_SX1262.zip", flashSize: "8MB" }
            ],
            "Displays": [
                { name: "Crowtech 7\" LCD", chip: "ESP32-S3", firmware: "Crowtech_LCD.zip" },
                { name: "Sunton 7\" LCD", chip: "ESP32-S3", firmware: "Sunton_LCD.zip", flashSize: "8MB" },
                { name: "JC3248W535EN LCD", chip: "ESP32-S3", firmware: "JC3248W535EN_LCD.zip", flashSize: "16MB" }
            ],
            "Additional": [
                { name: "Lolin S3 Pro", chip: "ESP32-S3", firmware: "Lolin_S3_Pro.zip" },
                { name: "Feberis Pro", chip: "ESP32", firmware: "FeberisPro.zip" },
                { name: "ACE C5", chip: "ESP32-C5", firmware: "ACE_C5.zip" },
                { name: "ACE S3", chip: "ESP32-S3", firmware: "ACE_S3.zip" },
                { name: "Hosyond E32R35T", chip: "ESP32", firmware: "Hosyond_E32R35T.zip" },
                { name: "Freenove FNK0104B", chip: "ESP32-S3", firmware: "Freenove_FNK0104B.zip", flashSize: "16MB" }
            ]
        };

        // Product thumbnails shown after choosing a vendor. Keep these as
        // direct manufacturer assets so the picker feels like a physical
        // board selector rather than a list of build names.
        const deviceImageMap = {
            "CrowPanel_1.28inch_Rotary.zip": "images/flasher/crowpanel-1-28inch-rotary.webp",
            "CrowPanel_5.79_Epaper.zip": "images/flasher/crowpanel-5-79-epaper.webp",
            "CrowPanel_4.2_Epaper.zip": "images/flasher/crowpanel-4-2-epaper.webp",
            "CrowPanel_Advance_7inch.zip": "images/flasher/crowpanel-advance-7.webp",
            "CrowPanel_Advance_5.zip": "images/flasher/crowpanel-advance-5.webp",
            "CrowPanel_Advance_43.zip": "images/flasher/crowpanel-advance-4-3.webp",
            "CrowPanel_Advance_35.zip": "images/flasher/crowpanel-advance-3-5.webp",
            "CrowPanel_Advance_28.zip": "images/flasher/crowpanel-advance-2-8.webp",
            "CrowPanel_Advance_24.zip": "images/flasher/crowpanel-advance-2-4.webp",
            "Banshee_C5.zip": "images/flasher/banshee.webp",
            "Banshee_S3.zip": "images/flasher/banshee.webp",
            "Banshee_Lite_C5.zip": "images/flasher/banshee.webp",
            "Banshee_Lite_S3.zip": "images/flasher/banshee.webp",
            "ghostboard.zip": "images/flasher/ghostboard.webp",
            "RabbitLabs_Minion.zip": "images/flasher/rabbitlabs-minion.webp",
            "Poltergeist.zip": "images/flasher/poltergeist.webp",
            "CYD2USB2.4Inch.zip": "images/flasher/cyd2usb.webp",
            "CYD2USB.zip": "images/flasher/cyd2usb.webp",
            "NM-CYD-C5.zip": "images/flasher/nm-cyd-c5.webp",
            "CYD2432S028R.zip": "images/flasher/cyd-2432s028r.webp",
            "MarauderV4_FlipperHub.zip": "images/flasher/marauder-v4.webp",
            "CrowPanel_Advanced_P4_5inch.zip": "images/flasher/crowpanel-p4-5.webp",
            "CrowPanel_Advanced_P4_7_9_10.1inch.zip": "images/flasher/crowpanel-p4-7.webp",
            "CrowPanel_Advanced_P4_7_9_10.1inch_v1.1.zip": "images/flasher/crowpanel-p4-7.webp",
            "LilyGo-TEmbedC1101.zip": "images/flasher/lilygo-t-embed-cc1101.webp",
            "LilyGo-T-Deck.zip": "images/flasher/lilygo-t-deck.webp",
            "LilyGo-S3TWatch-2020.zip": "images/flasher/lilygo-t-watch-s3.webp",
            "LilyGo-TDisplayS3-Touch.zip": "images/flasher/lilygo-t-display-s3-touch.webp",
            "ESP32-S3-Cardputer.zip": "images/flasher/m5stack-cardputer.webp",
            "CardputerADV.zip": "images/flasher/m5stack-cardputer-adv.webp",
            "M5Stack_CoreS3-SE.zip": "images/flasher/m5stack-cores3-se.webp",
            "M5Stack_AtomS3R.zip": "images/flasher/m5stack-atoms3r.webp",
            "Crowtech_LCD.zip": "images/flasher/crowtech-7-lcd.webp",
            "XIAO_S3_Sense.zip": "images/flasher/seeed-xiao-s3-sense.webp",
            "XIAO_C5.zip": "images/flasher/seeed-xiao-c5.webp",
            "XIAO_S3.zip": "images/flasher/seeed-xiao-s3.webp",
            "XIAO_S3_WIO_SX1262.zip": "images/flasher/seeed-xiao-s3.webp"
        };

        let espLoaderTerminal = {
            clean() {
                if (terminalElem) terminalElem.innerHTML = '';
            },
            writeLine(data) {
                if (terminalElem) {
                    terminalElem.innerHTML += escapeHtml(data) + '\n';
                    terminalElem.scrollTop = terminalElem.scrollHeight;
                }
                console.log(data);
            },
            write(data) {
                if (terminalElem) {
                    terminalElem.innerHTML += escapeHtml(data);
                    terminalElem.scrollTop = terminalElem.scrollHeight;
                }
                console.log(data);
            }
        };

        const deviceOptions = {
            'ESP32': {
                filters: [
                    { usbVendorId: 0x0403, usbProductId: 0x6010 },
                    { usbVendorId: 0x10C4, usbProductId: 0xEA60 },
                    { usbVendorId: 0x1A86, usbProductId: 0x7523 },
                    { usbVendorId: 0x0403, usbProductId: 0x6001 },
                    { usbVendorId: 0x303A, usbProductId: 0x1011 },
                    { usbVendorId: 0x1A86, usbProductId: 0x55D4 }
                ],
                defaultFlashMode: 'dio',
                defaultFlashFreq: '40m',
                defaultFlashSize: '4MB',
                appAddress: '0x10000',
                bootloaderAddress: '0x1000',
                partitionAddress: '0x8000'
            },
            'ESP32-S2': {
                filters: [
                    { usbVendorId: 0x303A, usbProductId: 0x0002 },
                    { usbVendorId: 0x10C4, usbProductId: 0xEA60 },
                    { usbVendorId: 0x0403, usbProductId: 0x6001 },
                    { usbVendorId: 0x303A, usbProductId: 0x1011 },
                    { usbVendorId: 0x1A86, usbProductId: 0x55D4 }
                ],
                defaultFlashMode: 'dio',
                defaultFlashFreq: '80m',
                defaultFlashSize: '4MB',
                appAddress: '0x10000',
                bootloaderAddress: '0x1000',
                partitionAddress: '0x8000'
            },
            'ESP32-S3': {
                filters: [
                    { usbVendorId: 0x303A, usbProductId: 0x1001 },
                    { usbVendorId: 0x10C4, usbProductId: 0xEA60 },
                    { usbVendorId: 0x0403, usbProductId: 0x6001 },
                    { usbVendorId: 0x303A, usbProductId: 0x1011 },
                    { usbVendorId: 0x1A86, usbProductId: 0x55D4 }
                ],
                defaultFlashMode: 'dio',
                defaultFlashFreq: '80m',
                defaultFlashSize: '8MB',
                appAddress: '0x10000',
                bootloaderAddress: '0x0',
                partitionAddress: '0x8000'
            },
            'ESP32-C3': {
                filters: [
                    { usbVendorId: 0x303A, usbProductId: 0x0005 },
                    { usbVendorId: 0x10C4, usbProductId: 0xEA60 },
                    { usbVendorId: 0x0403, usbProductId: 0x6001 },
                    { usbVendorId: 0x303A, usbProductId: 0x1011 },
                    { usbVendorId: 0x1A86, usbProductId: 0x55D4 }
                ],
                defaultFlashMode: 'dio',
                defaultFlashFreq: '40m',
                defaultFlashSize: '4MB',
                appAddress: '0x10000',
                bootloaderAddress: '0x0',
                partitionAddress: '0x8000'
            },
            'ESP32-C6': {
                filters: [
                    { usbVendorId: 0x303A, usbProductId: 0x1001 },
                    { usbVendorId: 0x10C4, usbProductId: 0xEA60 },
                    { usbVendorId: 0x0403, usbProductId: 0x6001 },
                    { usbVendorId: 0x303A, usbProductId: 0x1011 },
                    { usbVendorId: 0x1A86, usbProductId: 0x55D4 }
                ],
                defaultFlashMode: 'dio',
                defaultFlashFreq: '80m',
                defaultFlashSize: '4MB',
                appAddress: '0x10000',
                bootloaderAddress: '0x0',
                partitionAddress: '0x8000'
            },
            'ESP32-C5': {
                filters: [
                    { usbVendorId: 0x303A, usbProductId: 0x1001 },
                    { usbVendorId: 0x10C4, usbProductId: 0xEA60 },
                    { usbVendorId: 0x0403, usbProductId: 0x6001 },
                    { usbVendorId: 0x303A, usbProductId: 0x1011 },
                    { usbVendorId: 0x1A86, usbProductId: 0x55D4 }
                ],
                defaultFlashMode: 'dio',
                defaultFlashFreq: '80m',
                defaultFlashSize: '4MB',
                appAddress: '0x10000',
                bootloaderAddress: '0x2000',
                partitionAddress: '0x8000'
            },
            'ESP32-P4': {
                filters: [
                    { usbVendorId: 0x303A, usbProductId: 0x1001 },
                    { usbVendorId: 0x10C4, usbProductId: 0xEA60 },
                    { usbVendorId: 0x0403, usbProductId: 0x6001 },
                    { usbVendorId: 0x303A, usbProductId: 0x1011 },
                    { usbVendorId: 0x1A86, usbProductId: 0x55D4 }
                ],
                defaultFlashMode: 'dio',
                defaultFlashFreq: '80m',
                defaultFlashSize: '16MB',
                appAddress: '0x10000',
                bootloaderAddress: '0x2000',
                partitionAddress: '0x8000'
            }
        };

        const GHOST_ESP_OWNER = 'GhostESP-Revival';
        const GHOST_ESP_REPO = 'GhostESP';
        const GHOST_ESP_ZIP_PROXY_BASE = 'https://super-breeze-c8cd.flavouredjelly.workers.dev/?url=';
        const GHOST_ESP_API_PROXY_BASE = 'https://fragrant-flower-ba0b.creepersbeast.workers.dev/?url=';
        

        const ghostEspNiceNames = {
            "esp32-generic.zip": "Generic ESP32",
            "esp32s2-generic.zip": "Generic ESP32-S2",
            "esp32s3-generic.zip": "Generic ESP32-S3",
            "esp32c3-generic.zip": "Generic ESP32-C3",
            "esp32c6-generic.zip": "Generic ESP32-C6",
            "esp32c5-generic.zip": "Generic ESP32-C5",
            "esp32c5-generic-v01.zip": "Generic ESP32-C5 v01",
            "esp32v5_awok.zip": "Awok V5",
            "ACE_C5.zip": "ACE C5",
            "ACE_S3.zip": "ACE S3",
            "ghostboard.zip": "Rabbit Labs' GhostBoard",
            "MarauderV4_FlipperHub.zip": "Marauder V4 / FlipperHub",
            "MarauderV6_AwokDual.zip": "Marauder V6 / Awok Dual",
            "AwokMini.zip": "Awok Mini",
            "ESP32-S3-Cardputer.zip": "M5Stack Cardputer",
            "HeltecV3.zip": "Heltec V3",
            "CYD2USB.zip": "CYD2USB",
            "CYDMicroUSB.zip": "CYD MicroUSB",
            "CYDDualUSB.zip": "CYD Dual USB",
            "CYD2USB2.4Inch.zip": "CYD 2.4 Inch USB",
            "CYD2USB2.4Inch_C.zip": "CYD 2.4 Inch USB-C",
            "NM-CYD-C5.zip": "NM-CYD-C5",
            "CYD2432S028R.zip": "CYD2432S028R",
            "Waveshare_LCD.zip": "Waveshare 7\" LCD",
            "Crowtech_LCD.zip": "Crowtech 7\" LCD",
            "Sunton_LCD.zip": "Sunton 7\" LCD",
            "JC3248W535EN_LCD.zip": "JC3248W535EN LCD",
            "Flipper_JCMK_GPS.zip": "Flipper Dev-Board w/ JCMK GPS",
            "LilyGo-T-Deck.zip": "LilyGo T-Deck",
            "LilyGo-TEmbedC1101.zip": "LilyGo TEmbedC1101",
            "LilyGo-TDongleS3.zip": "LilyGo T-Dongle-S3",
            "LilyGo-TDongleC5.zip": "LilyGo T-Dongle-C5",
            "LilyGo-S3TWatch-2020.zip": "LilyGo S3 T-Watch 2020",
            "LilyGo-TDisplayS3-Touch.zip": "LilyGo TDisplay S3 Touch",
            "CrowPanel_1.28inch_Rotary.zip": "Elecrow CrowPanel 1.28-inch Rotary",
            "RabbitLabs_Minion.zip": "Rabbit Labs' Minion",
            "JCMK_DevBoardPro.zip": "JCMK DevBoard Pro",
            "CardputerADV.zip": "Cardputer ADV",
            "M5Stack_CoreS3-SE.zip": "M5Stack CoreS3-SE",
            "M5Stack_AtomS3R.zip": "M5Stack AtomS3R",
            "Lolin_S3_Pro.zip": "Lolin S3 Pro",
            "Poltergeist.zip": "Rabbit-Labs Poltergeist",
            "Banshee_C5.zip": "The Wired Hatter's Banshee C5",
            "Banshee_S3.zip": "The Wired Hatter's Banshee S3",
            "Banshee_Lite_C5.zip": "The Wired Hatter's Banshee Lite C5",
            "Banshee_Lite_S3.zip": "The Wired Hatter's Banshee Lite S3",
            "GhostLink_P1_Core.zip": "GhostLink P1 Core",
            "GhostLink_P1_Peer.zip": "GhostLink P1 Peer",
            "XIAO_S3_Sense.zip": "Seeed XIAO S3 Sense",
            "XIAO_C5.zip": "Seeed XIAO C5",
            "XIAO_S3.zip": "Seeed XIAO S3",
            "XIAO_S3_WIO_SX1262.zip": "Seeed XIAO ESP32S3 Wio-SX1262",
            "FeberisPro.zip": "Feberis Pro",
            "MarauderV8.zip": "Marauder V8",
            "MarauderPancake.zip": "Marauder Pancake"
            ,"Hosyond_E32R35T.zip": "Hosyond E32R35T",
            "Freenove_FNK0104B.zip": "Freenove FNK0104B",
            "Sputnik_SCR.zip": "Sputnik_SCR",
            "GhostCam.zip": "GhostCam",
            "Waveshare_C5_35.zip": "Waveshare C5 3.5"
            ,"CrowPanel_Advanced_P4_5inch.zip": "Elecrow CrowPanel Advanced P4 5-inch",
            "CrowPanel_5.79_Epaper.zip": "Elecrow CrowPanel 5.79-inch E-paper",
            "CrowPanel_4.2_Epaper.zip": "Elecrow CrowPanel 4.2-inch E-paper",
            "CrowPanel_Advanced_P4_7_9_10.1inch.zip": "Elecrow CrowPanel Advanced P4 7/9/10.1-inch (v1.2+)",
            "CrowPanel_Advanced_P4_7_9_10.1inch_v1.1.zip": "Elecrow CrowPanel Advanced P4 7/9/10.1-inch (v1.1)",
            "CrowPanel_Advance_7inch.zip": "Elecrow CrowPanel Advance 7-inch S3",
            "CrowPanel_Advance_5.zip": "Elecrow CrowPanel Advance 5-inch S3",
            "CrowPanel_Advance_43.zip": "Elecrow CrowPanel Advance 4.3-inch S3",
            "CrowPanel_Advance_35.zip": "Elecrow CrowPanel Advance 3.5-inch S3",
            "CrowPanel_Advance_28.zip": "Elecrow CrowPanel Advance 2.8-inch S3",
            "CrowPanel_Advance_24.zip": "Elecrow CrowPanel Advance 2.4-inch S3"
        };

        const ghostEspChipMapping = {
            "esp32": "ESP32",
            "esp32s2": "ESP32-S2",
            "esp32s3": "ESP32-S3",
            "esp32c3": "ESP32-C3",
            "esp32c6": "ESP32-C6",
            "esp32c5": "ESP32-C5"
            ,"esp32p4": "ESP32-P4"
        };

        // Brand to firmware build mapping for filtering
        const brandToFirmware = {
            "GhostLinkP1": ["GhostLink_P1_Core.zip", "GhostLink_P1_Peer.zip"],
            "TheWiredHatters": ["esp32-generic.zip", "MarauderV4_FlipperHub.zip", "Banshee_C5.zip", "Banshee_S3.zip", "Banshee_Lite_C5.zip", "Banshee_Lite_S3.zip", "GhostCam.zip", "Sputnik_SCR.zip"],
            "RabbitLabs": ["ghostboard.zip", "RabbitLabs_Minion.zip", "Poltergeist.zip", "CYD2USB2.4Inch.zip"],
            "Generic": ["esp32-generic.zip", "esp32s2-generic.zip", "esp32s3-generic.zip", "esp32c3-generic.zip", "esp32c6-generic.zip", "esp32c5-generic.zip", "esp32c5-generic-v01.zip"],
            "M5Stack": ["ESP32-S3-Cardputer.zip", "CardputerADV.zip", "M5Stack_CoreS3-SE.zip", "M5Stack_AtomS3R.zip"],
            "CYD": ["CYD2USB.zip", "CYDMicroUSB.zip", "CYDDualUSB.zip", "CYD2USB2.4Inch.zip", "CYD2USB2.4Inch_C.zip", "NM-CYD-C5.zip", "CYD2432S028R.zip"],
            "LilyGo": ["LilyGo-T-Deck.zip", "LilyGo-TEmbedC1101.zip", "LilyGo-TDongleS3.zip", "LilyGo-TDongleC5.zip", "LilyGo-S3TWatch-2020.zip", "LilyGo-TDisplayS3-Touch.zip"],
            "Awok": ["AwokMini.zip", "MarauderV4_FlipperHub.zip", "MarauderV6_AwokDual.zip", "esp32v5_awok.zip"],
            "Heltec": ["HeltecV3.zip"],
            "Waveshare": ["Waveshare_LCD.zip", "Waveshare_C5_35.zip"],
            "JCMK": ["JCMK_DevBoardPro.zip", "Flipper_JCMK_GPS.zip", "MarauderV4_FlipperHub.zip", "MarauderV6_AwokDual.zip", "MarauderV8.zip", "MarauderPancake.zip"],
            "Seeed": ["XIAO_S3_Sense.zip", "XIAO_C5.zip", "XIAO_S3.zip", "XIAO_S3_WIO_SX1262.zip"],
            "Displays": ["Crowtech_LCD.zip", "Sunton_LCD.zip", "JC3248W535EN_LCD.zip"],
            "Additional": ["Lolin_S3_Pro.zip", "FeberisPro.zip", "ACE_C5.zip", "ACE_S3.zip", "Hosyond_E32R35T.zip", "Freenove_FNK0104B.zip"]
            ,"Elecrow": ["CrowPanel_1.28inch_Rotary.zip", "CrowPanel_5.79_Epaper.zip", "CrowPanel_4.2_Epaper.zip", "CrowPanel_Advanced_P4_5inch.zip", "CrowPanel_Advanced_P4_7_9_10.1inch.zip", "CrowPanel_Advanced_P4_7_9_10.1inch_v1.1.zip", "CrowPanel_Advance_7inch.zip", "CrowPanel_Advance_5.zip", "CrowPanel_Advance_43.zip", "CrowPanel_Advance_35.zip", "CrowPanel_Advance_28.zip", "CrowPanel_Advance_24.zip"]
        };

        // Generic builds that should always show
        const genericBuilds = ["esp32-generic.zip", "esp32s2-generic.zip", "esp32s3-generic.zip", "esp32c3-generic.zip", "esp32c6-generic.zip", "esp32c5-generic.zip", "esp32c5-generic-v01.zip"];

        const buildTemplateToZip = {
            "ace_c5": "ACE_C5.zip",
            "ace_s3": "ACE_S3.zip",
            "unknown_board": "CYD2432S028R.zip",
            "cyd2usb": "CYD2USB.zip",
            "cyd2usb2.4inch": "CYD2USB2.4Inch.zip",
            "cyd2usb2.4inch_c_varient": "CYD2USB2.4Inch_C.zip",
            "nm-cyd-c5": "NM-CYD-C5.zip",
            "cyddualusb": "CYDDualUSB.zip",
            "cydmicrousb": "CYDMicroUSB.zip",
            "jc3248w535en": "JC3248W535EN_LCD.zip",
            "jcmk_devboardpro": "JCMK_DevBoardPro.zip",
            "jcmk devboard pro": "JCMK_DevBoardPro.zip",
            "s3twatch": "LilyGo-S3TWatch-2020.zip",
            "tdisplays3-touch": "LilyGo-TDisplayS3-Touch.zip",
            "lilygo t-display s3": "LilyGo-TDisplayS3-Touch.zip",
            "tembedc1101": "LilyGo-TEmbedC1101.zip",
            "lilygo tembedc1101": "LilyGo-TEmbedC1101.zip",
            "tdongles3": "LilyGo-TDongleS3.zip",
            "lilygo t-dongle-s3": "LilyGo-TDongleS3.zip",
            "lilygo tdongles3": "LilyGo-TDongleS3.zip",
            "tdonglec5": "LilyGo-TDongleC5.zip",
            "lilygo t-dongle-c5": "LilyGo-TDongleC5.zip",
            "lilygo tdonglec5": "LilyGo-TDongleC5.zip",
            "awokmini": "AwokMini.zip",
            "cardputer": "ESP32-S3-Cardputer.zip",
            "cardputeradv": "CardputerADV.zip",
            "cardputer adv": "CardputerADV.zip",
            "m5cores3se": "M5Stack_CoreS3-SE.zip",
            "configs/sdkconfig.m5cores3se": "M5Stack_CoreS3-SE.zip",
            "m5stack_cores3-se": "M5Stack_CoreS3-SE.zip",
            "atoms3r": "M5Stack_AtomS3R.zip",
            "configs/sdkconfig.atoms3r": "M5Stack_AtomS3R.zip",
            "m5stack_atoms3r": "M5Stack_AtomS3R.zip",
            "crowtech7inch": "Crowtech_LCD.zip",
            "default.esp32": "esp32-generic.zip",
            "default.esp32c3": "esp32c3-generic.zip",
            "default.esp32c5": "esp32c5-generic-v01.zip",
            "default.esp32c6": "esp32c6-generic.zip",
            "default.esp32s2": "esp32s2-generic.zip",
            "default.esp32s3": "esp32s3-generic.zip",
            "flipper.jcmk_gps": "Flipper_JCMK_GPS.zip",
            "ghostboard": "ghostboard.zip",
            "ghostlink_p1_core": "GhostLink_P1_Core.zip",
            "ghostlink_p1_peer": "GhostLink_P1_Peer.zip",
            "heltec wifi kit 32 v3": "HeltecV3.zip",
            "heltecv3": "HeltecV3.zip",
            "lolins3pro": "Lolin_S3_Pro.zip",
            "marauderv4": "MarauderV4_FlipperHub.zip",
            "marauderv6": "MarauderV6_AwokDual.zip",
            "minion": "RabbitLabs_Minion.zip",
            "poltergeist": "Poltergeist.zip",
            "somethingsomething": "Banshee_C5.zip",
            "somethingsomething2": "Banshee_S3.zip",
            "banshee-lc5": "Banshee_Lite_C5.zip",
            "banshee-ls3": "Banshee_Lite_S3.zip",
            "configs/sdkconfig.banshee-lc5": "Banshee_Lite_C5.zip",
            "configs/sdkconfig.banshee-ls3": "Banshee_Lite_S3.zip",
            "sunton7inch": "Sunton_LCD.zip",
            "tdeck": "LilyGo-T-Deck.zip",
            "waveshare7inch": "Waveshare_LCD.zip",
            "xiao_esp32c5": "XIAO_C5.zip",
            "xiao_esp32s3": "XIAO_S3.zip",
            "xiao_esp32s3_sense": "XIAO_S3_Sense.zip",
            "xiao_esp32s3_wio_sx1262": "XIAO_S3_WIO_SX1262.zip",
            "configs/sdkconfig.xiao_esp32s3_wio_sx1262": "XIAO_S3_WIO_SX1262.zip",
            "marauderv8": "MarauderV8.zip",
            "marauder v8": "MarauderV8.zip",
            "pancake": "MarauderPancake.zip",
            "marauder pancake": "MarauderPancake.zip",
            "hosyond e32r35t": "Hosyond_E32R35T.zip",
            "hosyond_e32r35t": "Hosyond_E32R35T.zip",
            "freenove_fnk0104b": "Freenove_FNK0104B.zip",
            "freenove fnk0104b": "Freenove_FNK0104B.zip",
            "sputnik_scr": "Sputnik_SCR.zip",
            "sputnik scr": "Sputnik_SCR.zip",
            "ghostcam": "GhostCam.zip",
            "waveshare c5 3.5": "Waveshare_C5_35.zip",
            "wavesharec5_35": "Waveshare_C5_35.zip",
            "waveshare_c5_35": "Waveshare_C5_35.zip"
            ,"crowpanel 1.28-inch rotary": "CrowPanel_1.28inch_Rotary.zip",
            "crowpanel 1.28 rotary": "CrowPanel_1.28inch_Rotary.zip",
            "crowpanel_1p28_rotary": "CrowPanel_1.28inch_Rotary.zip",
            "crowpanel advanced p4 5-inch": "CrowPanel_Advanced_P4_5inch.zip",
            "crowpanel 5.79-inch e-paper": "CrowPanel_5.79_Epaper.zip",
            "crowpanel 5.79 e-paper": "CrowPanel_5.79_Epaper.zip",
            "crowpanel_579_epaper": "CrowPanel_5.79_Epaper.zip",
            "crowpanel 4.2-inch e-paper": "CrowPanel_4.2_Epaper.zip",
            "crowpanel 4.2 e-paper": "CrowPanel_4.2_Epaper.zip",
            "crowpanel_42_epaper": "CrowPanel_4.2_Epaper.zip",
            "crowpanel_advanced_p4_rgb_800x480": "CrowPanel_Advanced_P4_5inch.zip",
            "crowpanel advanced p4 7/9/10.1-inch": "CrowPanel_Advanced_P4_7_9_10.1inch.zip",
            "crowpanel advanced p4 7/9/10.1-inch v1.1": "CrowPanel_Advanced_P4_7_9_10.1inch_v1.1.zip",
            "crowpanel_advanced_p4_mipi_1024x600": "CrowPanel_Advanced_P4_7_9_10.1inch.zip",
            "crowpanel_advanced_p4_mipi_1024x600_v11": "CrowPanel_Advanced_P4_7_9_10.1inch_v1.1.zip",
            "crowpanel_advance7": "CrowPanel_Advance_7inch.zip",
            "crowpanel advance 7-inch": "CrowPanel_Advance_7inch.zip",
            "crowpanel_advance_7inch": "CrowPanel_Advance_7inch.zip",
            "crowpanel_advance5": "CrowPanel_Advance_5.zip",
            "crowpanel advance 5-inch": "CrowPanel_Advance_5.zip",
            "crowpanel_advance_5": "CrowPanel_Advance_5.zip",
            "crowpanel_advance43": "CrowPanel_Advance_43.zip",
            "crowpanel advance 4.3-inch": "CrowPanel_Advance_43.zip",
            "crowpanel_advance_43": "CrowPanel_Advance_43.zip",
            "crowpanel_advance35": "CrowPanel_Advance_35.zip",
            "crowpanel advance 3.5-inch": "CrowPanel_Advance_35.zip",
            "crowpanel_advance_35": "CrowPanel_Advance_35.zip",
            "crowpanel_advance28": "CrowPanel_Advance_28.zip",
            "crowpanel advance 2.8-inch": "CrowPanel_Advance_28.zip",
            "crowpanel_advance_28": "CrowPanel_Advance_28.zip",
            "crowpanel_advance24": "CrowPanel_Advance_24.zip",
            "crowpanel advance 2.4-inch": "CrowPanel_Advance_24.zip",
            "crowpanel_advance_24": "CrowPanel_Advance_24.zip"
        };

        function normalizeBuildTemplate(value) {
            const cleaned = (value || '')
                .toLowerCase()
                .replace(/^sdkconfig\./, '')
                .replace(/^config_build_config_template\s*[=:]\s*/i, '')
                .replace(/,.*$/, '')
                .replace(/\s+/g, ' ')
                .trim();

            return cleaned.replace(/^"|"$/g, '');
        }

        function inferDeviceFromChipModel(model) {
            const compact = (model || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (compact.includes('ESP32S3')) return 'ESP32-S3';
            if (compact.includes('ESP32S2')) return 'ESP32-S2';
            if (compact.includes('ESP32C6')) return 'ESP32-C6';
            if (compact.includes('ESP32C5')) return 'ESP32-C5';
            if (compact.includes('ESP32C3')) return 'ESP32-C3';
            if (compact.includes('ESP32P4')) return 'ESP32-P4';
            if (compact.includes('ESP32')) return 'ESP32';
            return null;
        }

        function applyBuildTemplateMatch() {
            if (!detectedBuildTemplate || !ghostEspVariantSelect) return false;

            const templateKey = normalizeBuildTemplate(detectedBuildTemplate);
            const targetZip = buildTemplateToZip[templateKey];
            console.log('[Flasher] build template match:', {
                detectedBuildTemplate,
                templateKey,
                targetZip
            });
            if (!targetZip) {
                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = `Detected build template: ${detectedBuildTemplate}`;
                    ghostEspStatusElem.className = 'form-text text-muted mt-2';
                }
                return false;
            }

            const options = Array.from(ghostEspVariantSelect.options);
            const matchedOption = options.find(option => option.dataset.assetName === targetZip) ||
                options.find(option => (option.textContent || '').toLowerCase().includes(targetZip.replace(/\.zip$/i, '').toLowerCase()));
            console.log('[Flasher] build options:', options.map(option => ({
                text: option.textContent,
                asset: option.dataset.assetName,
                selected: option.selected
            })));
            if (!matchedOption) {
                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = `Detected ${detectedBuildTemplate}, but ${targetZip} is not available in this release/channel.`;
                    ghostEspStatusElem.className = 'form-text text-warning mt-2 loading';
                }
                return false;
            }

            if (ghostEspVariantSelect.value !== matchedOption.value) {
                ghostEspVariantSelect.value = matchedOption.value;
                loadGhostEspZip(matchedOption.value);
            }

            if (ghostEspStatusElem) {
                ghostEspStatusElem.textContent = `Auto-selected ${matchedOption.textContent} from build template: ${detectedBuildTemplate}`;
                ghostEspStatusElem.className = 'form-text text-success mt-2 success';
            }
            espLoaderTerminal.writeLine(`Matched build template ${detectedBuildTemplate} to ${targetZip}`);
            return true;
        }

        function applySelectedFirmwareMatch() {
            if (!selectedFirmwareAssetName || !ghostEspVariantSelect) return false;

            const options = Array.from(ghostEspVariantSelect.options)
                .filter(option => option.dataset.assetName === selectedFirmwareAssetName);
            const preferredLabel = (selectedFirmwareDisplayName || '').toLowerCase();
            const matchedOption = preferredLabel
                ? options.find(option => (option.textContent || '').toLowerCase().includes(preferredLabel)) || options[0]
                : options[0];

            if (!matchedOption) {
                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = `Selected build ${selectedFirmwareAssetName} is not available in this release/channel.`;
                    ghostEspStatusElem.className = 'form-text text-warning mt-2 loading';
                }
                return false;
            }

            if (ghostEspVariantSelect.value !== matchedOption.value) {
                ghostEspVariantSelect.value = matchedOption.value;
                loadGhostEspZip(matchedOption.value);
            }

            if (ghostEspStatusElem) {
                ghostEspStatusElem.textContent = `Auto-selected ${matchedOption.textContent} from your device choice.`;
                ghostEspStatusElem.className = 'form-text text-success mt-2 success';
            }
            espLoaderTerminal.writeLine(`Auto-selected firmware build ${selectedFirmwareAssetName}`);
            return true;
        }

        function setContinueToStep2Blocked(blocked) {
            if (!continueToStep2Btn) return;
            continueToStep2Btn.disabled = false;
            continueToStep2Btn.classList.toggle('is-disabled', blocked);
            continueToStep2Btn.setAttribute('aria-disabled', blocked ? 'true' : 'false');
        }

        function updateConnectButtonLabel() {
            if (!connectBtn || connected) return;
            if (selectedConnectionMode === 'detect') {
                connectBtn.innerHTML = '<i class="bi bi-usb-symbol"></i> Connect & Detect';
            } else if (selectedConnectionMode === 'manual') {
                connectBtn.innerHTML = '<i class="bi bi-usb-symbol"></i> Connect Bootloader';
            } else {
                connectBtn.innerHTML = '<i class="bi bi-usb-symbol"></i> Choose Mode First';
            }
        }

        const DRIVER_LINKS =
            '<a href="https://www.wch-ic.com/downloads/ch341ser_exe.html" target="_blank" rel="noopener">CH340/CH341 driver</a>' +
            ' or <a href="https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers" target="_blank" rel="noopener">CP210x driver</a>';

        function updatePlatformHint() {
            const hint = document.getElementById('flasherPlatformHint');
            if (!hint) return;
            const chip = (selectedDevice || '').toUpperCase();
            const nativeUsbChips = ['ESP32-S3', 'ESP32-S2', 'ESP32-C3', 'ESP32-C6', 'ESP32-C2'];
            const hasNativeUsb = nativeUsbChips.some(c => chip.startsWith(c));
            let html;
            if (chip && hasNativeUsb) {
                html = `<i class="bi bi-info-circle"></i><span><strong>${escapeHtml(chip)}:</strong> use the board's <strong>native USB</strong> port when it has one — no driver needed and download mode is automatic. Boards wired to a CH340/CP210x bridge instead need the ${DRIVER_LINKS} and manual boot mode: hold <strong>BOOT</strong>, press <strong>RESET</strong>, then release <strong>BOOT</strong>.</span>`;
            } else if (chip) {
                html = `<i class="bi bi-info-circle"></i><span><strong>${escapeHtml(chip)}:</strong> connects through a USB-UART bridge — install the ${DRIVER_LINKS}, plug in a <strong>data</strong> cable, then hold <strong>BOOT</strong>, press <strong>RESET</strong>, release <strong>BOOT</strong> to enter download mode.</span>`;
            } else {
                html = `<i class="bi bi-info-circle"></i><span><strong>Tip:</strong> S3/C3/C6 boards with native USB need no driver — download mode is automatic. Other boards need the ${DRIVER_LINKS} plus manual boot mode: hold <strong>BOOT</strong>, press <strong>RESET</strong>, release <strong>BOOT</strong>.</span>`;
            }
            hint.innerHTML = html;
        }

        function explainStep2Blocked() {
            let message;
            if (!selectedConnectionMode) {
                message = 'Choose Already Running GhostESP or Flash From Bootloader first.';
            } else if (selectedConnectionMode === 'detect') {
                message = 'Click Connect & Detect first. This only works if GhostESP is already running on the device.';
            } else if (!selectedDevice) {
                message = 'Select a chip or brand device, then click Connect Bootloader before continuing.';
            } else {
                message = `Click Connect Bootloader to connect your selected ${selectedDevice} before continuing.`;
            }
            espLoaderTerminal.writeLine(message);
            if (chipInfoElem) {
                chipInfoElem.innerHTML = `<span class="status-indicator status-disconnected"></span> ${message}`;
            }
            return message;
        }

        function getStep1AttentionTarget() {
            if (!selectedConnectionMode) return '#connectionModeChoice';
            if (selectedConnectionMode === 'detect') return '#connectionPanel';
            if (!selectedDevice) {
                const chipContainer = document.getElementById('chipSelectionContainer');
                if (selectedDeviceMethod === 'chip' && chipContainer && !chipContainer.classList.contains('d-none')) {
                    return '#chipSelectionContainer';
                }
                return '#brandSelectionContainer';
            }
            return '#connectionPanel';
        }

        function showContinueNudge(anchorBtn, message, attentionSelector) {
            if (!anchorBtn) return;
            const wrapper = anchorBtn.closest('.flasher-nav-right') || anchorBtn.parentElement;
            if (!wrapper) return;
            let bubble = wrapper.querySelector('.flasher-nudge');
            if (!bubble) {
                bubble = document.createElement('div');
                bubble.className = 'flasher-nudge';
                bubble.setAttribute('role', 'status');
                wrapper.appendChild(bubble);
            }
            bubble.innerHTML = `<i class="bi bi-info-circle"></i><span>${escapeHtml(message)}</span>`;
            requestAnimationFrame(() => bubble.classList.add('show'));
            if (wrapper._nudgeTimer) clearTimeout(wrapper._nudgeTimer);
            wrapper._nudgeTimer = setTimeout(() => bubble.classList.remove('show'), 3800);
            anchorBtn.classList.remove('shake');
            void anchorBtn.offsetWidth;
            anchorBtn.classList.add('shake');
            anchorBtn.addEventListener('animationend', () => anchorBtn.classList.remove('shake'), { once: true });
            if (attentionSelector) {
                const target = document.querySelector(attentionSelector);
                if (target) {
                    target.classList.add('nudge-attention');
                    setTimeout(() => target.classList.remove('nudge-attention'), 1600);
                }
            }
        }

        function explainConnectBlocked() {
            let message;
            if (!selectedConnectionMode) {
                message = 'Choose a connection mode first.';
            } else if (selectedConnectionMode === 'manual' && !selectedDevice) {
                message = 'Select a chip or brand device before connecting in bootloader mode.';
            } else {
                return false;
            }
            espLoaderTerminal.writeLine(message);
            if (chipInfoElem) {
                chipInfoElem.innerHTML = `<span class="status-indicator status-disconnected"></span> ${message}`;
            }
            return true;
        }

        function selectConnectionMode(mode) {
            selectedConnectionMode = mode;
            const connectionPanel = document.getElementById('connectionPanel');
            const manualDeviceSelection = document.getElementById('manualDeviceSelection');

            document.querySelectorAll('[data-connection-mode]').forEach(card => {
                card.classList.toggle('selected', card.dataset.connectionMode === mode);
            });

            /* Detect needs the panel immediately; bootloader flashing should
             * reveal it only after a concrete chip/board has been selected. */
            if (connectionPanel) {
                connectionPanel.classList.toggle('d-none', mode !== 'detect' && !selectedDevice);
            }
            if (manualDeviceSelection) manualDeviceSelection.classList.toggle('d-none', mode !== 'manual');

            if (mode === 'detect') {
                selectedDevice = null;
                selectedBrand = null;
                selectedFirmwareAssetName = null;
                selectedFirmwareDisplayName = null;
                if (connectionPanel) connectionPanel.classList.remove('d-none');
                document.querySelectorAll('.flasher-device-card').forEach(card => card.classList.remove('selected'));
                backToBrandCards();
                espLoaderTerminal.writeLine('Selected Connect & Detect. Use this only when GhostESP is already running on the device.');
                if (chipInfoElem) {
                    chipInfoElem.innerHTML = '<span class="status-indicator status-disconnected"></span> Ready to connect to running GhostESP';
                }
            } else {
                espLoaderTerminal.writeLine('Selected bootloader flashing. Choose your chip or board, then connect in bootloader mode.');
                if (chipInfoElem) {
                    chipInfoElem.innerHTML = '<span class="status-indicator status-disconnected"></span> Select a chip or board, then connect bootloader';
                }
            }

            updateConnectButtonLabel();
            updatePlatformHint();
            setContinueToStep2Blocked(!connected);
        }

        function getSelectedBaudrate() {
            const selected = parseInt(baudrateSelect?.value || '115200', 10);
            return Number.isFinite(selected) ? selected : 115200;
        }

        async function applySelectedBootloaderBaudrate() {
            if (!espLoader || !inBootloaderMode) return;

            const selectedBaudrate = getSelectedBaudrate();
            if (activeBootloaderBaudrate === selectedBaudrate) return;

            espLoaderTerminal.writeLine(`Applying selected baud rate: ${selectedBaudrate}`);
            espLoader.baudrate = selectedBaudrate;
            await espLoader.changeBaud();
            activeBootloaderBaudrate = selectedBaudrate;
        }

        async function syncDetectedFlashSize() {
            if (!espLoader) return false;

            const flashId = (await espLoader.readFlashId()) & 0xFFFFFF;
            if (flashId === 0 || flashId === 0xFFFFFF) {
                espLoaderTerminal.writeLine(`Flash size detection failed; using selected size ${flashSizeSelect?.value || 'unknown'}.`);
                return false;
            }

            const sizeId = (flashId >>> 16) & 0xFF;
            const detectedSize = espLoader.DETECTED_FLASH_SIZES?.[sizeId];
            if (!detectedSize || !flashSizeSelect?.querySelector(`option[value="${detectedSize}"]`)) {
                espLoaderTerminal.writeLine(`Flash ID 0x${flashId.toString(16)} has unsupported size code 0x${sizeId.toString(16)}; using selected size ${flashSizeSelect?.value || 'unknown'}.`);
                return false;
            }

            flashSizeSelect.value = detectedSize;
            const step3FlashSize = getElementById('flashSize3');
            if (step3FlashSize) step3FlashSize.value = detectedSize;
            espLoaderTerminal.writeLine(`Detected physical flash size: ${detectedSize} (ID 0x${flashId.toString(16)})`);
            updateFlashSummary();
            return true;
        }

        const ghostEspZipToTarget = {
            "esp32-generic.zip": "esp32",
            "esp32s2-generic.zip": "esp32s2",
            "esp32s3-generic.zip": "esp32s3",
            "esp32c3-generic.zip": "esp32c3",
            "esp32c5-generic.zip": "esp32c5",
            "esp32c5-generic-v01.zip": "esp32c5",
            "esp32c6-generic.zip": "esp32c6",
            "CrowPanel_Advanced_P4_5inch.zip": "esp32p4",
            "CrowPanel_Advanced_P4_7_9_10.1inch.zip": "esp32p4",
            "CrowPanel_Advanced_P4_7_9_10.1inch_v1.1.zip": "esp32p4",
            "esp32v5_awok.zip": "esp32s2",
            "ACE_C5.zip": "esp32c5",
            "ACE_S3.zip": "esp32s3",
            "ghostboard.zip": "esp32c6",
            "MarauderV4_FlipperHub.zip": "esp32",
            "MarauderV6_AwokDual.zip": "esp32",
            "AwokMini.zip": "esp32s2",
            "ESP32-S3-Cardputer.zip": "esp32s3",
            "HeltecV3.zip": "esp32s3",
            "CYD2USB.zip": "esp32",
            "CYDMicroUSB.zip": "esp32",
            "CYDDualUSB.zip": "esp32",
            "CYD2USB2.4Inch.zip": "esp32",
            "CYD2USB2.4Inch_C.zip": "esp32",
            "NM-CYD-C5.zip": "esp32c5",
            "CYD2432S028R.zip": "esp32",
            "Waveshare_LCD.zip": "esp32s3",
            "Crowtech_LCD.zip": "esp32s3",
            "Sunton_LCD.zip": "esp32s3",
            "JC3248W535EN_LCD.zip": "esp32s3",
            "CrowPanel_1.28inch_Rotary.zip": "esp32s3",
            "CrowPanel_5.79_Epaper.zip": "esp32s3",
            "CrowPanel_4.2_Epaper.zip": "esp32s3",
            "Flipper_JCMK_GPS.zip": "esp32s2",
            "LilyGo-T-Deck.zip": "esp32s3",
            "LilyGo-TEmbedC1101.zip": "esp32s3",
            "LilyGo-TDongleS3.zip": "esp32s3",
            "LilyGo-TDongleC5.zip": "esp32c5",
            "LilyGo-S3TWatch-2020.zip": "esp32s3",
            "LilyGo-TDisplayS3-Touch.zip": "esp32s3",
            "JCMK_DevBoardPro.zip": "esp32",
            "RabbitLabs_Minion.zip": "esp32",
            "CardputerADV.zip": "esp32s3",
            "M5Stack_CoreS3-SE.zip": "esp32s3",
            "M5Stack_AtomS3R.zip": "esp32s3",
            "Lolin_S3_Pro.zip": "esp32s3",
            "Poltergeist.zip": "esp32c5",
            "Banshee_C5.zip": "esp32c5",
            "Banshee_S3.zip": "esp32s3",
            "Banshee_Lite_C5.zip": "esp32c5",
            "Banshee_Lite_S3.zip": "esp32s3",
            "GhostLink_P1_Core.zip": "esp32s3",
            "GhostLink_P1_Peer.zip": "esp32c3",
            "XIAO_S3_Sense.zip": "esp32s3",
            "XIAO_C5.zip": "esp32c5",
            "XIAO_S3.zip": "esp32s3",
            "XIAO_S3_WIO_SX1262.zip": "esp32s3",
            "FeberisPro.zip": "esp32",
            "MarauderV8.zip": "esp32c5",
            "MarauderPancake.zip": "esp32c5",
            "Hosyond_E32R35T.zip": "esp32",
            "Freenove_FNK0104B.zip": "esp32s3",
            "Sputnik_SCR.zip": "esp32c5",
            "GhostCam.zip": "esp32s3",
            "Waveshare_C5_35.zip": "esp32c5"
        };

        document.querySelectorAll('[data-connection-mode]').forEach(card => {
            card.addEventListener('click', () => selectConnectionMode(card.dataset.connectionMode));
        });

        // --- Event Listeners: Step Navigation ---
        if (continueToStep2Btn) {
            continueToStep2Btn.addEventListener('click', () => {
                if (!connected) {
                    const message = explainStep2Blocked();
                    showContinueNudge(continueToStep2Btn, message, getStep1AttentionTarget());
                    return;
                }

                goToStep(2);
                if (selectedFirmwareMethod === 'download') {
                    populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand)
                        .catch(err => console.error('Error populating GhostESP dropdown:', err));
                }
            });
        }

        if (backToStep1Btn) {
            backToStep1Btn.addEventListener('click', () => goToStep(1));
        }

        if (continueToStep3Btn) {
            continueToStep3Btn.addEventListener('click', () => {
                if (connected && hasFirmwareFilesSelected()) {
                    updateFlashSummary();
                    goToStep(3);
                } else if (connected) {
                    const message = 'Select a firmware build first.';
                    espLoaderTerminal.writeLine(message);
                    showContinueNudge(continueToStep3Btn, message, '#ghostEspVariantSelect');
                } else {
                    const message = 'Please connect to a device first';
                    espLoaderTerminal.writeLine(message);
                    showContinueNudge(continueToStep3Btn, message, '#connectionPanel');
                }
            });
            // The button is disabled until connected + firmware chosen, so
            // clicks land on the tooltip wrapper instead — still show the nudge.
            const step3Wrapper = continueToStep3Btn.closest('span');
            if (step3Wrapper) {
                step3Wrapper.addEventListener('click', (e) => {
                    if (continueToStep3Btn.disabled) {
                        e.preventDefault();
                        const message = !connected
                            ? 'Please connect to a device first'
                            : 'Select a firmware build first.';
                        espLoaderTerminal.writeLine(message);
                        showContinueNudge(continueToStep3Btn, message, !connected ? '#connectionPanel' : '#ghostEspVariantSelect');
                    }
                }, true);
            }
        }

        if (backToStep2Btn) {
            backToStep2Btn.addEventListener('click', () => goToStep(2));
        }

        if (startOverBtn) {
            startOverBtn.addEventListener('click', () => {
                clearExtractedData();
                clearManualInputs();
                if (connected) {
                    disconnect().then(() => goToStep(1));
                } else {
                    goToStep(1);
                }
            });
        }

        // --- Event Listeners: Device Method Toggle (Chip vs Brand) ---
        const methodCards = document.querySelectorAll('#deviceMethodToggle .flasher-toggle-btn');
        const chipSelectionContainer = getElementById('chipSelectionContainer');
        const brandSelectionContainer = getElementById('brandSelectionContainer');

        methodCards.forEach(card => {
            card.addEventListener('click', () => {
                methodCards.forEach(c => c.classList.remove('active'));
                card.classList.add('active');
                selectedDeviceMethod = card.dataset.method;
                
                // Clear previous selection when switching methods
                document.querySelectorAll('.flasher-device-card').forEach(c => c.classList.remove('selected'));
                selectedDevice = null;
                selectedBrand = null;
                selectedFirmwareAssetName = null;
                selectedFirmwareDisplayName = null;
                updateConnectButtonLabel();
                updatePlatformHint();
                setContinueToStep2Blocked(!connected);
                
                if (selectedDeviceMethod === 'chip') {
                    if (chipSelectionContainer) chipSelectionContainer.classList.remove('d-none');
                    if (brandSelectionContainer) brandSelectionContainer.classList.add('d-none');
                    backToBrandCards();
                    espLoaderTerminal.writeLine('Switched to chip model selection');
                } else {
                    if (chipSelectionContainer) chipSelectionContainer.classList.add('d-none');
                    if (brandSelectionContainer) brandSelectionContainer.classList.remove('d-none');
                    espLoaderTerminal.writeLine('Switched to board brand selection');
                }
            });
        });

        // --- Brand Drill-Down Logic ---
        function showBrandDeviceCards(brand) {
            const brandCardsGrid = document.getElementById('brandCardsGrid');
            const brandDeviceGrid = document.getElementById('brandDeviceGrid');
            const backWrapper = document.getElementById('brandBackBtnWrapper');

            if (!brandCardsGrid || !brandDeviceGrid || !backWrapper) return;

            const devices = brandDeviceMap[brand];
            if (!devices || devices.length === 0) return;

            // Fade out brand cards
            brandCardsGrid.style.transition = 'opacity 0.3s ease';
            brandCardsGrid.style.opacity = '0';

            setTimeout(() => {
                brandCardsGrid.classList.add('d-none');
                brandDeviceGrid.innerHTML = '';

                devices.forEach(dev => {
                    const card = document.createElement('div');
                    card.className = 'flasher-device-card device-card';
                    card.dataset.device = dev.chip;
                    card.dataset.firmware = dev.firmware;
                    const image = dev.image || deviceImageMap[dev.firmware];
                    card.innerHTML = `
                        <div class="flasher-device-thumb${image ? '' : ' flasher-device-thumb-placeholder'}">
                            ${image ? `<img src="${image}" alt="${dev.name}" loading="lazy">` : `<i class="bi bi-cpu" aria-hidden="true"></i>`}
                        </div>
                        <div class="flasher-device-name">${dev.name}</div>
                        <div class="flasher-device-meta">
                            <span>${dev.chip}</span>
                        </div>
                    `;
                    card.addEventListener('click', () => {
                        // Deselect all device cards
                        brandDeviceGrid.querySelectorAll('.flasher-device-card').forEach(c => c.classList.remove('selected'));
                        card.classList.add('selected');
                        selectedDevice = dev.chip;
                        selectedBrand = brand;
                        selectedSide = `${dev.name} (${dev.chip})`;
                        selectedFirmwareAssetName = dev.firmware;
                        selectedFirmwareDisplayName = dev.name;
                        const connectionPanel = document.getElementById('connectionPanel');
                        if (connectionPanel) connectionPanel.classList.remove('d-none');
                        espLoaderTerminal.writeLine(`Selected: ${selectedSide}`);
                        updateDefaultAddresses();
                        if (dev.flashSize && flashSizeSelect) {
                            flashSizeSelect.value = dev.flashSize;
                            const step3FlashSize = getElementById('flashSize3');
                            if (step3FlashSize) step3FlashSize.value = dev.flashSize;
                        }
                        updateConnectButtonLabel();
                        setContinueToStep2Blocked(!connected);
                        if (selectedFirmwareMethod === 'download') {
                            populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand)
                                .catch(err => console.error('Error repopulating GhostESP after device change:', err));
                        }
                    });
                    brandDeviceGrid.appendChild(card);
                });

                brandDeviceGrid.classList.remove('d-none');
                brandDeviceGrid.style.opacity = '0';
                brandDeviceGrid.style.transition = 'opacity 0.3s ease';
                requestAnimationFrame(() => {
                    brandDeviceGrid.classList.add('visible');
                    brandDeviceGrid.style.opacity = '1';
                });

                backWrapper.style.display = 'block';
            }, 300);
        }

        function backToBrandCards() {
            const brandCardsGrid = document.getElementById('brandCardsGrid');
            const brandDeviceGrid = document.getElementById('brandDeviceGrid');
            const backWrapper = document.getElementById('brandBackBtnWrapper');

            if (!brandCardsGrid || !brandDeviceGrid || !backWrapper) return;

            brandDeviceGrid.style.transition = 'opacity 0.3s ease';
            brandDeviceGrid.style.opacity = '0';

            setTimeout(() => {
                brandDeviceGrid.classList.remove('visible');
                brandDeviceGrid.classList.add('d-none');
                brandDeviceGrid.innerHTML = '';

                brandCardsGrid.classList.remove('d-none');
                brandCardsGrid.style.opacity = '0';
                brandCardsGrid.style.transition = 'opacity 0.3s ease';
                requestAnimationFrame(() => {
                    brandCardsGrid.style.opacity = '1';
                });

                backWrapper.style.display = 'none';
            }, 300);
        }

        // --- Event Listeners: Back to brands button ---
        const brandBackBtn = document.getElementById('brandBackBtn');
        if (brandBackBtn) {
            brandBackBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                backToBrandCards();
            });
        }

        // --- Event Listeners: Device Cards ---
        const deviceCards = document.querySelectorAll('.flasher-device-card');
        deviceCards.forEach(card => {
            card.addEventListener('click', () => {
                // Handle brand card selection (drill down)
                if (card.classList.contains('brand-card')) {
                    const brand = card.dataset.brand;
                    if (brand && brandDeviceMap[brand]) {
                        showBrandDeviceCards(brand);
                        return;
                    }
                }

                // Only deselect cards within the same container
                const container = card.closest('.flasher-device-grid');
                if (container) {
                    container.querySelectorAll('.flasher-device-card').forEach(c => c.classList.remove('selected'));
                }
                card.classList.add('selected');
                selectedDevice = card.dataset.device;
                selectedBrand = card.dataset.brand || null;
                selectedSide = selectedBrand ? `${selectedBrand} (${selectedDevice})` : selectedDevice;
                selectedFirmwareAssetName = card.dataset.firmware || null;
                selectedFirmwareDisplayName = null;
                const selectedConnectionPanel = document.getElementById('connectionPanel');
                if (selectedConnectionPanel) selectedConnectionPanel.classList.remove('d-none');
                espLoaderTerminal.writeLine(`Selected: ${selectedSide}`);
                updateDefaultAddresses();
                updateConnectButtonLabel();
                updatePlatformHint();
                setContinueToStep2Blocked(!connected);
                if (selectedFirmwareMethod === 'download') {
                    populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand)
                        .catch(err => console.error('Error repopulating GhostESP after device change:', err));
                }
                if (connected && lastDetectedChipModel) {
                    checkChipMismatch(lastDetectedChipModel);
                }
            });
        });

        // --- Event Listeners: Connect / Disconnect ---
        if (connectBtn) connectBtn.addEventListener('click', () => {
            if (explainConnectBlocked()) return;

            if (selectedConnectionMode === 'manual') {
                espLoaderTerminal.writeLine(`Selected chip: ${selectedDevice}. Connecting in bootloader mode...`);
                connectBootloader().then(success => {
                    if (success) espLoaderTerminal.writeLine('Bootloader connection successful.');
                }).catch(err => {
                    espLoaderTerminal.writeLine(`Bootloader connection failed: ${err.message}`);
                });
            } else if (selectedConnectionMode === 'detect') {
                connect();
            }
        });
        if (disconnectBtn) disconnectBtn.addEventListener('click', disconnect);

        // --- Event Listeners: Flash / Erase / Reset ---
        if (flashBtn) flashBtn.addEventListener('click', flash);
        if (eraseBtn) eraseBtn.addEventListener('click', eraseFlash);
        if (resetBtn) resetBtn.addEventListener('click', resetDevice);

        // --- Event Listeners: Firmware Method Choice ---
        if (choiceDownloadCard) {
            choiceDownloadCard.addEventListener('click', () => {
                selectFirmwareMethod('download');
            });
        }
        if (choiceManualCard) {
            choiceManualCard.addEventListener('click', () => {
                selectFirmwareMethod('manual');
            });
        }



        // --- Event Listeners: GhostESP Release Toggle (Stable / Prerelease) ---
        if (releaseToggle) {
            const releaseBtns = releaseToggle.querySelectorAll('[data-release]');
            releaseBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                    const releaseType = btn.getAttribute('data-release');
                    releaseBtns.forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    ghostEspReleaseType = releaseType;
                    if (ghostEspVariantSelect) ghostEspVariantSelect.selectedIndex = 0;
                    clearExtractedData();
                    if (downloadOptionsContainer && !downloadOptionsContainer.classList.contains('d-none')) {
                        populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand)
                            .catch(err => console.error('Error repopulating GhostESP after release toggle:', err));
                    }
                });
            });
        }

        // --- Event Listeners: GhostESP Variant Select ---
        if (ghostEspVariantSelect) {
            ghostEspVariantSelect.addEventListener('change', () => {
                loadGhostEspZip(ghostEspVariantSelect.value);
            });
        }

        // --- Event Listeners: Binary Type Toggle ---
        if (binaryTypeButtons && binaryTypeButtons.length > 0) {
            binaryTypeButtons.forEach(button => {
                button.addEventListener('click', () => {
                    binaryTypeButtons.forEach(btn => btn.classList.remove('active'));
                    if (appFirmwareSection) appFirmwareSection.classList.add('d-none');
                    if (bootloaderFirmwareSection) bootloaderFirmwareSection.classList.add('d-none');
                    if (partitionFirmwareSection) partitionFirmwareSection.classList.add('d-none');
                    button.classList.add('active');
                    const binaryType = button.dataset.binary;
                    if (binaryType === 'app' && appFirmwareSection) {
                        appFirmwareSection.classList.remove('d-none');
                    } else if (binaryType === 'bootloader' && bootloaderFirmwareSection) {
                        bootloaderFirmwareSection.classList.remove('d-none');
                    } else if (binaryType === 'partition' && partitionFirmwareSection) {
                        partitionFirmwareSection.classList.remove('d-none');
                    }
                });
            });
        }

        // --- Event Listeners: Terminal Toggle ---
        if (terminalToggleBtn && terminalElem) {
            terminalToggleBtn.addEventListener('click', () => {
                terminalElem.classList.toggle('open');
                const group = terminalToggleBtn.closest('.flasher-terminal-group');
                if (group) group.classList.toggle('open', terminalElem.classList.contains('open'));
                terminalToggleBtn.setAttribute('aria-expanded', terminalElem.classList.contains('open') ? 'true' : 'false');
                const isHidden = terminalElem.classList.contains('d-none');
                const icon = terminalToggleBtn.querySelector('i');
                if (icon) {
                    icon.className = isHidden ? 'bi bi-terminal' : 'bi bi-terminal-fill';
                }
            });
        }

        // --- Copy Log button ---
        const copyLogBtn = getElementById('copyLogBtn', { optional: true });
        if (copyLogBtn && terminalElem) {
            const copyTerminalLog = () => {
                const selectedOption = ghostEspVariantSelect?.options?.[ghostEspVariantSelect.selectedIndex];
                const header = [
                    'GhostESP Web Flasher log',
                    'Device: ' + (selectedSide || selectedDevice || 'unknown'),
                    'Chip detected: ' + (chipType || lastDetectedChipModel || 'unknown'),
                    'Mode: ' + (selectedConnectionMode || 'unknown'),
                    'Firmware: ' + (selectedOption?.text || 'unknown'),
                    '-----------------------------'
                ].join('\n');
                const payload = header + '\n' + (terminalElem.textContent || '');

                const done = (ok) => {
                    if (ok) {
                        copyLogBtn.innerHTML = '<i class="bi bi-check-lg"></i> Copied';
                        setTimeout(() => { copyLogBtn.innerHTML = '<i class="bi bi-clipboard"></i> Copy Log'; }, 2000);
                    } else {
                        copyLogBtn.innerHTML = '<i class="bi bi-exclamation-triangle"></i> Failed';
                        setTimeout(() => { copyLogBtn.innerHTML = '<i class="bi bi-clipboard"></i> Copy Log'; }, 2000);
                    }
                };

                if (navigator.clipboard && window.isSecureContext) {
                    navigator.clipboard.writeText(payload).then(() => done(true)).catch(() => done(false));
                } else {
                    const ta = document.createElement('textarea');
                    ta.value = payload;
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    let ok = false;
                    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
                    document.body.removeChild(ta);
                    done(ok);
                }
            };
            copyLogBtn.addEventListener('click', copyTerminalLog);
        }

        // --- Event Listeners: Stuck / Help Buttons ---
        const stuckButtons = document.querySelectorAll('.stuck-button');
        stuckButtons.forEach(button => {
            button.addEventListener('click', (event) => {
                event.preventDefault();
                const step = button.dataset.step;
                const modalId = `stuckModalStep${step}`;
                const modalElement = document.getElementById(modalId);
                if (modalElement && bootstrap && bootstrap.Modal) {
                    try {
                        const modalInstance = new bootstrap.Modal(modalElement);
                        modalInstance.show();
                    } catch (e) {
                        console.error('Error showing help modal:', e);
                        espLoaderTerminal.writeLine(`Error showing help: ${e.message}`);
                    }
                } else {
                    espLoaderTerminal.writeLine(`Could not open help for step ${step}`);
                }
            });
        });

        // --- Core Functions ---

        function goToStep(step) {
            for (let i = 1; i <= 3; i++) {
                const container = document.getElementById(`step${i}`);
                const stepper = document.getElementById(`stepper${i}`);
                if (container) container.classList.remove('active');
                if (stepper) {
                    stepper.classList.remove('active');
                    stepper.classList.remove('completed');
                }
            }
            const targetContainer = document.getElementById(`step${step}`);
            if (targetContainer) targetContainer.classList.add('active');
            for (let i = 1; i <= 3; i++) {
                const stepper = document.getElementById(`stepper${i}`);
                if (stepper) {
                    if (i < step) {
                        stepper.classList.add('completed');
                    } else if (i === step) {
                        stepper.classList.add('active');
                    }
                }
            }
            currentStep = step;
            updateButtonStates();
        }

        function updateDefaultAddresses() {
            if (selectedDevice && deviceOptions[selectedDevice]) {
                const options = deviceOptions[selectedDevice];
                if (flashModeSelect) flashModeSelect.value = options.defaultFlashMode;
                if (flashFreqSelect) flashFreqSelect.value = options.defaultFlashFreq;
                if (flashSizeSelect) flashSizeSelect.value = options.defaultFlashSize;
                if (appAddressInput) appAddressInput.value = options.appAddress;
                if (bootloaderAddressInput) bootloaderAddressInput.value = options.bootloaderAddress;
                if (partitionAddressInput) partitionAddressInput.value = options.partitionAddress;
            }
        }

        async function connect() {
            if (connectBtn) connectBtn.disabled = true;

            try {
                espLoaderTerminal.writeLine(`Requesting WebSerial port. Select your device from the popup...`);

                // Connect in normal serial mode (not bootloader)
                normalSerialPort = await navigator.serial.requestPort();
                await normalSerialPort.open({ baudRate: 115200 });

                connected = true;
                inBootloaderMode = false;
                if (!selectedSide) selectedSide = selectedDevice || 'GhostESP device';
                
                espLoaderTerminal.writeLine(`Connected to ${selectedSide} in normal mode`);
                chipInfoElem.innerHTML = `<span class="status-indicator status-connected"></span> Connected to ${selectedSide} <span class="flasher-status-sub">— Detecting chip info...</span>`;
                updateStatusIndicator('success', 'Connected', `${selectedSide} (Normal Mode)`);
                updateButtonStates();

                // Fetch chipinfo from device
                let gotChipInfo = await fetchChipInfoNormal({ detectWrongBaud: true });

                if (gotChipInfo === 'wrong-baud') {
                    espLoaderTerminal.writeLine("Wrong baud rate detected, switching to 460800...");
                    if (chipInfoElem) {
                        const sub = chipInfoElem.querySelector('.flasher-status-sub');
                        if (sub) sub.textContent = '— Switching to 460800 baud...';
                    }
                    try {
                        await normalSerialPort.close();
                        await normalSerialPort.open({ baudRate: 460800 });
                        gotChipInfo = await fetchChipInfoNormal({ detectWrongBaud: false });
                        if (gotChipInfo === true) {
                            espLoaderTerminal.writeLine("Chip info received at 460800 baud");
                        } else if (gotChipInfo === 'got-response' || gotChipInfo === 'wrong-baud') {
                            espLoaderTerminal.writeLine("Connected at 460800 baud");
                        } else {
                            espLoaderTerminal.writeLine("No chip info response at 460800");
                            if (chipInfoElem) {
                                const sub = chipInfoElem.querySelector('.flasher-status-sub');
                                if (sub) sub.textContent = '— Chip info unavailable';
                            }
                        }
                    } catch (retryErr) {
                        espLoaderTerminal.writeLine(`Retry at 460800 failed: ${retryErr.message}`);
                        try {
                            await normalSerialPort.close();
                            await normalSerialPort.open({ baudRate: 115200 });
                        } catch (_) {}
                    }
                } else if (!gotChipInfo) {
                    espLoaderTerminal.writeLine("No response at 115200 baud, retrying at 460800...");
                    if (chipInfoElem) {
                        const sub = chipInfoElem.querySelector('.flasher-status-sub');
                        if (sub) sub.textContent = '— Retrying at 460800 baud...';
                    }
                    try {
                        await normalSerialPort.close();
                        await normalSerialPort.open({ baudRate: 460800 });
                        gotChipInfo = await fetchChipInfoNormal({ detectWrongBaud: false });
                        if (gotChipInfo === true) {
                            espLoaderTerminal.writeLine("Chip info received at 460800 baud");
                        } else {
                            espLoaderTerminal.writeLine("No chip info response at 460800 either");
                            if (chipInfoElem) {
                                const sub = chipInfoElem.querySelector('.flasher-status-sub');
                                if (sub) sub.textContent = '— Chip info unavailable';
                            }
                        }
                    } catch (retryErr) {
                        espLoaderTerminal.writeLine(`Retry at 460800 failed: ${retryErr.message}`);
                        try {
                            await normalSerialPort.close();
                            await normalSerialPort.open({ baudRate: 115200 });
                        } catch (_) {}
                    }
                }

                // Initialize screen mirror
                await initFlasherMirror();

                const mirrorWorking = screenDisplay && screenDisplay.classList.contains('visible');

                if (gotChipInfo === true || mirrorWorking) {
                    if (chipInfoElem) {
                        const sub = chipInfoElem.querySelector('.flasher-status-sub');
                        if (sub && gotChipInfo === true && mirrorWorking) {
                            sub.textContent = '— Mirror & chip info OK';
                        } else if (sub && gotChipInfo === true) {
                            sub.textContent = `— ${detectedBuildTemplate || 'Chip detected'}`;
                        } else if (sub) {
                            sub.textContent = '— Mirror active, no chip info';
                        }
                    }
                    setContinueToStep2Blocked(false);
                    if (selectedFirmwareMethod === 'download') {
                        await populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand);
                    }
                    goToStep(2);
                } else {
                    if (chipInfoElem) {
                        chipInfoElem.innerHTML = `<span class="status-indicator status-connected"></span> Connected <span class="flasher-status-sub">— Couldn't detect device, select manually below</span>`;
                    }
                    espLoaderTerminal.writeLine("No chip info or screen mirror. Please select your device manually.");
                    if (connectBtn) connectBtn.disabled = false;
                }
            } catch (error) {
                console.error("Error during connection:", error);
                let userMessage = `Error: ${error.message}`;
                let chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Connection failed`;
                let statusTitle = 'Connection Failed';
                let statusDetails = `Error: ${error.message}`;
                const errorStr = error.message.toLowerCase();
                if (errorStr.includes("failed to connect") ||
                    errorStr.includes("timed out waiting for packet") ||
                    errorStr.includes("invalid head of packet") ||
                    errorStr.includes("no serial data received")) {
                    userMessage = `Connection failed. Ensure the device is in bootloader mode (hold BOOT, press RESET) and try again. (Error: ${error.message})`;
                    chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Failed: Check Bootloader Mode`;
                    statusTitle = 'Check Bootloader Mode';
                    statusDetails = 'Hold BOOT/FLASH, press RESET, then try connecting.';
                } else if (errorStr.includes("access denied") ||
                    errorStr.includes("port is already open") ||
                    errorStr.includes("failed to open serial port")) {
                    userMessage = `Error: Could not open serial port. Is it already open in another program? Close other connections and try again. (Error: ${error.message})`;
                    chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Failed: Port In Use?`;
                    statusTitle = 'Port Access Error';
                    statusDetails = 'Close other serial programs and retry.';
                } else if (errorStr.includes("the device has been lost")) {
                    userMessage = `Error: Device disconnected during connection attempt. Check cable and connection. (Error: ${error.message})`;
                    chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Failed: Device Lost`;
                    statusTitle = 'Device Disconnected';
                    statusDetails = 'Check USB cable and connection.';
                }
                espLoaderTerminal.writeLine(userMessage);
                if (chipInfoElem) chipInfoElem.innerHTML = chipInfoMessage;
                if (connectBtn) connectBtn.disabled = false;
                connected = false;
                activeBootloaderBaudrate = null;
                updateButtonStates();
                updateStatusIndicator('error', statusTitle, statusDetails);
            }
        }

        async function fetchChipInfoNormal({ detectWrongBaud = true } = {}) {
            if (!normalSerialPort?.readable || !normalSerialPort?.writable) return false;

            let reader = null;
            let writer = null;

            try {
                espLoaderTerminal.writeLine("Fetching chipinfo from device...");
                if (chipInfoElem) {
                    const sub = chipInfoElem.querySelector('.flasher-status-sub');
                    if (sub) sub.textContent = '— Requesting chip info...';
                }

                // Drain stale buffered data
                try {
                    const drainReader = normalSerialPort.readable.getReader();
                    const drainDeadline = Date.now() + 300;
                    while (Date.now() < drainDeadline) {
                        const { value, done } = await Promise.race([
                            drainReader.read(),
                            new Promise(resolve => setTimeout(() => resolve({ value: null, done: true }), 100))
                        ]);
                        if (done || !value) break;
                    }
                    drainReader.releaseLock();
                } catch (_) {}

                let response = '';
                const encoder = new TextEncoder();

                for (let attempt = 1; attempt <= 2; attempt++) {
                    response = '';
                    let rawBytes = 0;
                    let nonTextBytes = 0;

                    writer = normalSerialPort.writable.getWriter();
                    await writer.write(encoder.encode(`${attempt === 1 ? '\n' : ''}chipinfo\n`));
                    writer.releaseLock();
                    writer = null;

                    reader = normalSerialPort.readable.getReader();
                    const deadline = Date.now() + 5000;

                    while (Date.now() < deadline) {
                        const remaining = Math.max(50, deadline - Date.now());
                        const { value, done } = await Promise.race([
                            reader.read(),
                            new Promise(resolve => setTimeout(() => resolve({ value: null, done: true }), remaining))
                        ]);
                        if (done) break;
                        if (value) {
                            rawBytes += value.length;
                            let asciiChunk = '';
                            for (const byte of value) {
                                const isTextByte = byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126) || byte === 0x1b;
                                if (!isTextByte) nonTextBytes++;
                                if (isTextByte) asciiChunk += String.fromCharCode(byte);
                            }
                            if (detectWrongBaud && rawBytes > 20 && nonTextBytes / rawBytes > 0.35) {
                                espLoaderTerminal.writeLine("Garbled response detected (baud rate mismatch)");
                                reader.releaseLock();
                                reader = null;
                                return 'wrong-baud';
                            }
                            response += asciiChunk.replace(/\x1b\[[0-9;]*m/g, '');
                            if (response.includes('[CHIPINFO_END]')) break;
                            const cleaned = response.replace(/[\x00-\x1f\x7f-\xff\uFFFD]/g, '').trim();
                            if (detectWrongBaud && rawBytes > 20 && cleaned.length < rawBytes * 0.3) {
                                espLoaderTerminal.writeLine("Garbled response detected (baud rate mismatch)");
                                reader.releaseLock();
                                reader = null;
                                return 'wrong-baud';
                            }
                        }
                    }
                    if (reader) { reader.releaseLock(); reader = null; }

                    if (response.includes('[CHIPINFO_END]')) break;
                    if (attempt < 2 && (/unsupported\s+command|unknown\s+command|not\s+recognized/i.test(response) || !response.includes('[CHIPINFO_START]'))) {
                        espLoaderTerminal.writeLine("Chipinfo response incomplete, retrying command...");
                        await new Promise(resolve => setTimeout(resolve, 250));
                    } else {
                        break;
                    }
                }

                if (response) {
                    console.log('[Flasher] chipinfo raw response:', response);
                    const parsed = parseChipInfo(response);
                    console.log('[Flasher] parsed chipinfo:', parsed);
                    if (Object.keys(parsed).length > 0) {
                        displayChipInfo(parsed);
                        espLoaderTerminal.writeLine("Chip info parsed successfully");
                        if (chipInfoElem) {
                            const sub = chipInfoElem.querySelector('.flasher-status-sub');
                            if (sub) sub.textContent = `— ${parsed.CHIP_MODEL || 'Chip detected'}`;
                        }
                        // Show detected chip model
                        lastDetectedChipModel = parsed.CHIP_MODEL || '';
                        if (detectedChipInfoElem) detectedChipInfoElem.style.display = 'flex';
                        if (detectedChipModelElem) detectedChipModelElem.textContent = lastDetectedChipModel || 'Unknown';
                        // Check for mismatch
                        checkChipMismatch(lastDetectedChipModel);
                        return true;
                    } else if (/unsupported\s+command|unknown\s+command|not\s+recognized/i.test(response)) {
                        espLoaderTerminal.writeLine("Device does not support chipinfo command");
                        if (chipInfoElem) {
                            const sub = chipInfoElem.querySelector('.flasher-status-sub');
                            if (sub) sub.textContent = '— chipinfo not supported by firmware';
                        }
                        return false;
                    } else {
                        espLoaderTerminal.writeLine("Could not parse chip info from response");
                        if (chipInfoElem) {
                            const sub = chipInfoElem.querySelector('.flasher-status-sub');
                            if (sub) sub.textContent = '— Chip info unavailable';
                        }
                        return response.trim().length > 0 ? 'got-response' : false;
                    }
                } else {
                    espLoaderTerminal.writeLine("No response to chipinfo command");
                    if (chipInfoElem) {
                        const sub = chipInfoElem.querySelector('.flasher-status-sub');
                        if (sub) sub.textContent = '— No chip info response';
                    }
                }
            } catch (error) {
                espLoaderTerminal.writeLine(`Error fetching chipinfo: ${error.message}`);
                if (chipInfoElem) {
                    const sub = chipInfoElem.querySelector('.flasher-status-sub');
                    if (sub) sub.textContent = '— Chip info failed';
                }
            } finally {
                try { if (reader) reader.releaseLock(); } catch (_) { }
                try { if (writer) writer.releaseLock(); } catch (_) { }
            }
            return false;
        }

        async function connectBootloader() {
            if (connectBtn) connectBtn.disabled = true;
            try {
                espLoaderTerminal.writeLine(`Requesting WebSerial port for bootloader mode...`);
                normalSerialPort = await navigator.serial.requestPort();

                transport = new window.esptoolJS.Transport(normalSerialPort);
                espLoader = new window.esptoolJS.ESPLoader({
                    transport: transport,
                    baudrate: getSelectedBaudrate(),
                    terminal: espLoaderTerminal,
                    enableTracing: true
                });

                chipType = await espLoader.main();
                inBootloaderMode = true;
                activeBootloaderBaudrate = getSelectedBaudrate();
                connected = true;
                await syncDetectedFlashSize();
                if (!selectedSide) selectedSide = selectedDevice || 'GhostESP device';

                espLoaderTerminal.writeLine(`Connected to ${selectedSide} in bootloader mode (${chipType})`);
                chipInfoElem.innerHTML = `<span class="status-indicator status-connected"></span> Connected to ${selectedSide} <span class="flasher-status-sub">-- Bootloader mode (${chipType})</span>`;
                updateStatusIndicator('success', 'Connected', `${selectedSide} (Bootloader Mode)`);
                updateButtonStates();

                let mismatchAction = 'continue';
                if (selectedDevice && chipType) {
                    if (chipModelsMismatch(selectedDevice, chipType)) {
                        chipMismatchWarningElem.style.display = 'inline-flex';
                        espLoaderTerminal.writeLine(`WARNING: Chip mismatch! Selected ${selectedDevice} but detected ${chipType}`);
                        if (chipInfoElem) {
                            const sub = chipInfoElem.querySelector('.flasher-status-sub');
                            if (sub) sub.textContent = `-- Mismatch: detected ${chipType} (selected ${selectedDevice})`;
                        }
                        mismatchAction = await showChipMismatchPopup(selectedDevice, chipType);
                    } else {
                        chipMismatchWarningElem.style.display = 'none';
                    }
                }

                if (mismatchAction === 'stay') {
                    espLoaderTerminal.writeLine('Stayed on connection step after chip mismatch warning.');
                    return true;
                }
                if (mismatchAction === 'switch') {
                    const oldSel = selectedDevice;
                    await applyDetectedChipSelection(chipType);
                    espLoaderTerminal.writeLine(`Auto-switched selection from ${oldSel} to ${chipType} based on the detected chip.`);
                }

                // Proceed to step 2 directly
                setContinueToStep2Blocked(false);
                if (selectedFirmwareMethod === 'download') {
                    await populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand);
                }
                goToStep(2);
                return true;
            } catch (error) {
                console.error("Error during bootloader connection:", error);
                let userMessage = `Error: ${error.message}`;
                let chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Connection failed`;
                let statusTitle = 'Connection Failed';
                let statusDetails = `Error: ${error.message}`;
                const errorStr = error.message.toLowerCase();
                if (errorStr.includes("failed to connect") ||
                    errorStr.includes("timed out waiting for packet") ||
                    errorStr.includes("invalid head of packet") ||
                    errorStr.includes("no serial data received")) {
                    userMessage = `Connection failed. Ensure the device is in bootloader mode (hold BOOT, press RESET) and try again. (Error: ${error.message})`;
                    chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Failed: Check Bootloader Mode`;
                    statusTitle = 'Check Bootloader Mode';
                    statusDetails = 'Hold BOOT/FLASH, press RESET, then try connecting.';
                } else if (errorStr.includes("access denied") ||
                    errorStr.includes("port is already open") ||
                    errorStr.includes("failed to open serial port")) {
                    userMessage = `Error: Could not open serial port. Is it already open in another program? Close other connections and try again. (Error: ${error.message})`;
                    chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Failed: Port In Use?`;
                    statusTitle = 'Port Access Error';
                    statusDetails = 'Close other serial programs and retry.';
                } else if (errorStr.includes("the device has been lost")) {
                    userMessage = `Error: Device disconnected during connection attempt. Check cable and connection. (Error: ${error.message})`;
                    chipInfoMessage = `<span class="status-indicator status-disconnected"></span> Failed: Device Lost`;
                    statusTitle = 'Device Disconnected';
                    statusDetails = 'Check USB cable and connection.';
                }
                espLoaderTerminal.writeLine(userMessage);
                if (chipInfoElem) chipInfoElem.innerHTML = chipInfoMessage;
                if (connectBtn) connectBtn.disabled = false;
                connected = false;
                activeBootloaderBaudrate = null;
                updateButtonStates();
                updateStatusIndicator('error', statusTitle, statusDetails);
                return false;
            }
        }

        async function disconnect() {
            try {
                await stopFlasherMirror();

                // Clean up bootloader connection first because esptool owns the port there.
                if (transport && espLoader) {
                    await transport.disconnect();
                    transport = null;
                    espLoader = null;
                }

                // Clean up normal serial connection
                if (normalSerialReader) {
                    await normalSerialReader.cancel();
                    normalSerialReader.releaseLock();
                    normalSerialReader = null;
                }
                if (normalSerialWriter) {
                    normalSerialWriter.releaseLock();
                    normalSerialWriter = null;
                }
                if (normalSerialPort) {
                    try { await normalSerialPort.close(); } catch (_) { }
                    normalSerialPort = null;
                }
                
                espLoaderTerminal.writeLine("Disconnected from device");
                connected = false;
                inBootloaderMode = false;
                activeBootloaderBaudrate = null;
                updateButtonStates();
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-disconnected"></span> Disconnected`;
                if (detectedChipInfoElem) detectedChipInfoElem.style.display = 'none';
                if (chipMismatchWarningElem) chipMismatchWarningElem.style.display = 'none';
                lastDetectedChipModel = '';
                if (continueToStep3Btn) continueToStep3Btn.disabled = true;
                clearChipInfoDisplay();
                
                return true;
            } catch (error) {
                console.error(error);
                espLoaderTerminal.writeLine(`Error disconnecting: ${error.message}`);
                connected = false;
                inBootloaderMode = false;
                activeBootloaderBaudrate = null;
                updateButtonStates();
                return false;
            }
        }

        async function flash() {
            if (!connected) {
                espLoaderTerminal.writeLine("Not connected to a device");
                return;
            }
            if (!hasFirmwareFilesSelected()) {
                espLoaderTerminal.writeLine("Please select/load at least one firmware file");
                return;
            }

            if (flashETAElem) flashETAElem.textContent = '';
            const savedDevice = selectedDevice;
            const savedSide = selectedSide;

            if (flashBtn) flashBtn.disabled = true;
            if (eraseBtn) eraseBtn.disabled = true;
            if (disconnectBtn) disconnectBtn.disabled = true;
            if (resetBtn) resetBtn.disabled = true;

            let flashStartTime = null;

            if (window.__gaLoaded === true && typeof window.gtag === 'function') {
                window.gtag('event', 'flash_start', {
                    device: savedDevice || 'unknown'
                });
            }

            try {
                espLoaderTerminal.writeLine("Preparing to flash...");
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-flashing"></span> Preparing Flash...`;
                updateStatusIndicator('flashing', 'Preparing flash...', '');

                // If in normal mode, switch to bootloader mode
                if (!inBootloaderMode) {
                    espLoaderTerminal.writeLine("Switching to bootloader mode...");

                    await stopFlasherMirror();

                    if (normalSerialReader) {
                        try { await normalSerialReader.cancel(); } catch (_) { }
                        try { normalSerialReader.releaseLock(); } catch (_) { }
                        normalSerialReader = null;
                    }
                    if (normalSerialWriter) {
                        try { normalSerialWriter.releaseLock(); } catch (_) { }
                        normalSerialWriter = null;
                    }
                    if (!normalSerialPort) {
                        throw new Error('Serial port unavailable. Reconnect the device and try again.');
                    }
                    try {
                        await normalSerialPort.close();
                    } catch (_) { }

                    await new Promise(resolve => setTimeout(resolve, 250));

                    transport = new window.esptoolJS.Transport(normalSerialPort);
                    espLoader = new window.esptoolJS.ESPLoader({
                        transport: transport,
                        baudrate: getSelectedBaudrate(),
                        terminal: espLoaderTerminal,
                        enableTracing: true
                    });
                    chipType = await espLoader.main();
                    inBootloaderMode = true;
                    activeBootloaderBaudrate = getSelectedBaudrate();
                    connected = true;
                    await syncDetectedFlashSize();
                    espLoaderTerminal.writeLine(`Connected in bootloader mode (${chipType})`);
                }

                await applySelectedBootloaderBaudrate();

                let eraseSuccessful = true;
                if (eraseAllCheckbox && eraseAllCheckbox.checked) {
                    espLoaderTerminal.writeLine("Erase requested before flashing. This may take a moment...");
                    updateStatusIndicator('flashing', 'Erasing flash...', 'This may take a moment...');
                    try {
                        await eraseFlashInternal();
                    } catch (eraseError) {
                        espLoaderTerminal.writeLine(`Erase failed: ${eraseError.message}. Aborting flash operation.`);
                        if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-error"></span> Erase Failed`;
                        updateStatusIndicator('error', 'Erase Failed', eraseError.message);
                        eraseSuccessful = false;
                    }
                } else {
                    espLoaderTerminal.writeLine("Skipping erase step.");
                }

                if (!eraseSuccessful) {
                    updateButtonStates();
                    return;
                }

                espLoaderTerminal.writeLine("Processing firmware files...");
                updateStatusIndicator('flashing', 'Processing files...', '');

                const fileArray = [];
                const source = selectedFirmwareMethod === 'download' ? 'download' : 'manual';

                if (source === 'download' && extractedGhostEspFiles) {
                    espLoaderTerminal.writeLine("Using auto-loaded GhostESP files...");
                    for (const key in extractedGhostEspFiles) {
                        const fileInfo = extractedGhostEspFiles[key];
                        if (fileInfo.data) {
                            const flashAddress = parseInt(fileInfo.addressInput.value, 16);
                            const uint8Data = new Uint8Array(fileInfo.data);
                            fileArray.push({
                                data: uint8Data,
                                address: flashAddress,
                                name: fileInfo.name,
                                type: fileInfo.type
                            });
                            espLoaderTerminal.writeLine(`Prepared ${fileInfo.name} for address 0x${flashAddress.toString(16)}`);
                        }
                    }
                } else {
                    espLoaderTerminal.writeLine("Using manually selected files...");
                    for (const [inputElem, addressInput, fileType] of [
                        [appFileInput, appAddressInput, 'Application'],
                        [bootloaderFileInput, bootloaderAddressInput, 'Bootloader'],
                        [partitionFileInput, partitionAddressInput, 'Partition']
                    ]) {
                        if (inputElem?.files?.length > 0) {
                            const file = inputElem.files[0];
                            const firmware = await file.arrayBuffer();
                            const flashAddress = parseInt(addressInput.value, 16);
                            const uint8Data = new Uint8Array(firmware);
                            fileArray.push({
                                data: uint8Data,
                                address: flashAddress,
                                name: file.name,
                                type: fileType,
                                size: uint8Data.length
                            });
                            espLoaderTerminal.writeLine(`Prepared ${file.name} for address 0x${flashAddress.toString(16)}`);
                        }
                    }
                }

                if (fileArray.length === 0) {
                    espLoaderTerminal.writeLine("No firmware data found to flash.");
                    updateButtonStates();
                    return;
                }

                fileArray.sort((a, b) => a.address - b.address);

                chipType = espLoader.chip.CHIP_NAME;
                let correctBootloaderOffset = 0x1000;
                if (chipType.includes("ESP32-S3") ||
                    chipType.includes("ESP32-C3") ||
                    chipType.includes("ESP32-C6") ||
                    chipType.includes("ESP32-H2") ||
                    chipType.includes("ESP32-C2")) {
                    correctBootloaderOffset = 0x0;
                } else if (chipType.includes("ESP32-P4") || chipType.includes("ESP32-C5")) {
                    correctBootloaderOffset = 0x2000;
                }

                let offsetAdjusted = false;
                for (let i = 0; i < fileArray.length; i++) {
                    if (fileArray[i].type === 'Bootloader' &&
                        fileArray[i].address !== correctBootloaderOffset) {
                        espLoaderTerminal.writeLine(`WARNING: Bootloader address 0x${fileArray[i].address.toString(16)} does not match expected offset 0x${correctBootloaderOffset.toString(16)} for ${chipType}. Adjusting.`);
                        fileArray[i].address = correctBootloaderOffset;
                        offsetAdjusted = true;
                    }
                }
                if (offsetAdjusted) {
                    fileArray.sort((a, b) => a.address - b.address);
                    espLoaderTerminal.writeLine("Re-sorted files after bootloader address correction.");
                }

                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-flashing"></span> Flashing...`;
                updateStatusIndicator('flashing', 'Flashing firmware...', 'Do not disconnect');

                const formatTime = (seconds) => {
                    const mins = Math.floor(seconds / 60);
                    const secs = Math.floor(seconds % 60);
                    return `${mins}m ${secs}s`;
                };

                const flashOptions = {
                    fileArray: fileArray.map(item => ({ data: item.data, address: item.address })),
                    flashSize: flashSizeSelect ? flashSizeSelect.value : 'keep',
                    flashMode: flashModeSelect ? flashModeSelect.value : 'dio',
                    flashFreq: flashFreqSelect ? flashFreqSelect.value : '40m',
                    eraseAll: false,
                    compress: true,
                    reportProgress: (fileIndex, written, total) => {
                        const percentage = Math.floor((written / total) * 100);
                        if (flashProgressElem) flashProgressElem.style.width = `${percentage}%`;
                        const fileName = fileArray[fileIndex] ? fileArray[fileIndex].name : `File ${fileIndex + 1}`;
                        espLoaderTerminal.writeLine(`Flashing ${fileName}: ${percentage}% (${written}/${total} bytes)`);

                        if (flashStartTime && written > 0 && flashETAElem) {
                            const currentTime = Date.now();
                            const elapsedTimeSeconds = (currentTime - flashStartTime) / 1000;
                            if (elapsedTimeSeconds > 1) {
                                const bytesPerSecond = written / elapsedTimeSeconds;
                                if (bytesPerSecond > 0) {
                                    const remainingBytes = total - written;
                                    const remainingSeconds = remainingBytes / bytesPerSecond;
                                    flashETAElem.textContent = `ETA: ${formatTime(remainingSeconds)}`;
                                } else {
                                    flashETAElem.textContent = 'ETA: Calculating...';
                                }
                            } else {
                                flashETAElem.textContent = 'ETA: Calculating...';
                            }
                        } else if (flashETAElem) {
                            flashETAElem.textContent = '';
                        }
                    }
                };

                espLoaderTerminal.writeLine(`Flash size: ${flashOptions.flashSize} (selected: ${flashSizeSelect ? flashSizeSelect.value : 'N/A'})`);

                let flashSuccess = false;
                let retryCount = 0;
                const maxRetries = 2;
                flashStartTime = Date.now();

                while (!flashSuccess && retryCount <= maxRetries) {
                    try {
                        espLoaderTerminal.writeLine(`Starting flash write operation${retryCount > 0 ? ` (attempt ${retryCount + 1})` : ''}...`);
                        await espLoader.writeFlash(flashOptions);
                        flashSuccess = true;
                        espLoaderTerminal.writeLine("\nFlash write complete!");
                    } catch (flashError) {
                        if (/doesn't fit in the available flash/i.test(flashError.message)) {
                            throw flashError;
                        }
                        retryCount++;
                        if (retryCount <= maxRetries) {
                            espLoaderTerminal.writeLine(`\nFlash write attempt failed: ${flashError.message}. Retrying...`);
                            try {
                                await espLoader.sync();
                            } catch (e) { }
                        } else {
                            throw flashError;
                        }
                    }
                }

                if (flashProgressElem) flashProgressElem.style.width = '100%';
                if (flashETAElem) flashETAElem.textContent = '';
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-success"></span> Flash Complete`;
                updateStatusIndicator('success', 'Flash complete!', 'Attempting device reset...');

                if (window.__gaLoaded === true && typeof window.gtag === 'function') {
                    window.gtag('event', 'flash_complete', {
                        device: savedDevice || 'unknown',
                        duration_seconds: flashStartTime ? Math.round((Date.now() - flashStartTime) / 1000) : 0
                    });
                }


                let resetOk = false;
                try {
                    resetOk = await resetIntoApp();
                    await new Promise(resolve => setTimeout(resolve, 500));
                } catch (resetError) {
                    console.error("Reset failed:", resetError);
                    espLoaderTerminal.writeLine(`Note: Reset failed: ${resetError.message}. Manual reset may be required.`);
                }

                if (window.__gaLoaded === true && typeof window.gtag === 'function') {
                    window.gtag('event', 'flash_reset', {
                        success: resetOk ? 'yes' : 'no',
                        device: savedDevice || 'unknown'
                    });
                }

                try {
                    await disconnect();
                } catch (err) {
                    espLoaderTerminal.writeLine(`Note: Disconnect error after reset: ${err.message}`);
                } finally {
                    const actionContainer = flashBtn?.parentElement;
                    if (actionContainer) {
                        actionContainer.innerHTML = `
                            <button id="flashBtn" class="btn btn-primary" disabled>
                                <i class="bi bi-lightning"></i> Flash Firmware
                            </button>
                            <button id="eraseBtn" class="btn btn-danger" disabled>
                                <i class="bi bi-trash"></i> Erase Flash
                            </button>
                            <button id="resetBtn" class="btn btn-secondary" disabled>
                                <i class="bi bi-arrow-repeat"></i> Reset Device
                            </button>
                            <div class="flasher-handoff">
                                <p class="flasher-handoff-title"><i class="bi bi-check-circle-fill"></i> GhostESP is installed</p>
                                <p style="font-size:0.85rem;opacity:0.85;margin:0 0 0.75rem 0;">Your next stop: the Dashboard. Connect your device to configure it, manage files, and explore apps.</p>
                                <div class="flasher-handoff-links">
                                    <a href="/dashboard" class="btn btn-primary" data-track="cta_post_flash_dashboard">Open Dashboard ↗</a>
                                    <a href="/dashboard?tab=store" class="flasher-handoff-link" data-track="cta_post_flash_store">Explore apps</a>
                                    <a href="/donate" class="flasher-handoff-link" data-track="cta_post_flash_donate">Support development</a>
                                    <a href="https://discord.gg/5cyNmUMgwh" target="_blank" rel="noopener" class="flasher-handoff-link"><i class="bi bi-discord"></i> Get help on Discord</a>
                                </div>
                            </div>
                        `;
                        flashBtn = document.getElementById('flashBtn');
                        eraseBtn = document.getElementById('eraseBtn');
                        resetBtn = document.getElementById('resetBtn');
                        if (flashBtn) flashBtn.addEventListener('click', flash);
                        if (eraseBtn) eraseBtn.addEventListener('click', eraseFlash);
                        if (resetBtn) resetBtn.addEventListener('click', resetDevice);
                        if (window.GhostStar && typeof window.GhostStar.hydrate === 'function') {
                            try { window.GhostStar.hydrate(actionContainer); } catch (e) {}
                        }
                    }
                    connected = false;
                    updateButtonStates();
                    espLoaderTerminal.writeLine(`Flash process complete. Device ${resetOk ? 'reset successfully' : 'may need a manual reset (RESET button)'}.`);
                    updateStatusIndicator('success', 'Flash Complete', resetOk ? 'Device reset. Open the Dashboard to get started.' : 'Press the RESET button on the board if it did not restart. Disconnected.');
                }

            } catch (error) {
                console.error("Error during flash process:", error);
                espLoaderTerminal.writeLine(`\nError flashing: ${error.message}`);
                if (window.__gaLoaded === true && typeof window.gtag === 'function') {
                    window.gtag('event', 'flash_error', {
                        device: savedDevice || 'unknown',
                        error_message: (error.message || 'unknown').substring(0, 100)
                    });
                }
                if (flashETAElem) flashETAElem.textContent = '';
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-error"></span> Flash failed`;
                if (flashProgressElem) flashProgressElem.style.width = '0%';
                updateStatusIndicator('error', 'Flash failed', error.message);
            } finally {
                updateButtonStates();
            }
        }

        async function eraseFlashInternal() {
            if (!connected || !espLoader) {
                espLoaderTerminal.writeLine("Not connected to a device to erase.");
                throw new Error("Device not connected for erasing.");
            }

            if (globalStatusElem) {
                globalStatusElem.textContent = 'Erasing flash, please wait... This may take a moment.';
                globalStatusElem.className = 'alert alert-warning mt-3';
                globalStatusElem.classList.remove('d-none');
            }

            try {
                espLoaderTerminal.writeLine("Erasing flash (this may take a moment)...");
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-flashing"></span> Erasing...`;
                updateStatusIndicator('flashing', 'Erasing flash...', 'This may take a moment...');

                await applySelectedBootloaderBaudrate();

                await espLoader.eraseFlash();

                espLoaderTerminal.writeLine("Flash erased successfully");
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-connected"></span> Flash erased`;
                updateStatusIndicator('success', 'Flash erased', 'Ready to flash firmware');

                if (globalStatusElem) {
                    globalStatusElem.textContent = 'Flash erased successfully.';
                    globalStatusElem.className = 'alert alert-success mt-3';
                    setTimeout(() => globalStatusElem.classList.add('d-none'), 3000);
                }
                return true;
            } catch (error) {
                console.error("Error during erase:", error);
                espLoaderTerminal.writeLine(`Error erasing flash: ${error.message}`);
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-disconnected"></span> Erase failed`;
                updateStatusIndicator('error', 'Erase failed', error.message);

                if (globalStatusElem) {
                    globalStatusElem.textContent = `Error erasing flash: ${error.message}`;
                    globalStatusElem.className = 'alert alert-danger mt-3';
                    setTimeout(() => globalStatusElem.classList.add('d-none'), 5000);
                }
                throw error;
            }
        }

        async function eraseFlash() {
            if (!connected || !espLoader) {
                espLoaderTerminal.writeLine("Not connected to a device");
                return;
            }
            if (eraseBtn) eraseBtn.disabled = true;
            if (flashBtn) flashBtn.disabled = true;
            if (resetBtn) resetBtn.disabled = true;

            try {
                await eraseFlashInternal();
            } catch (error) {
                espLoaderTerminal.writeLine("Standalone erase operation failed.");
            } finally {
                updateButtonStates();
            }
        }

        // Reset the connected device back into app mode after flashing.
        // esptool-js's softReset(true) is a no-op on ESP32, and softReset()
        // throws once the flash stub is loaded, so we pulse the physical
        // DTR/RTS lines instead (matching ESP Web Tools / ESP Terminator):
        //   1) esptool hardware reset (works on boards with an auto-reset
        //      circuit, e.g. CH340/CP210x/FTDI dev kits)
        //   2) manual signal pulse on the Web Serial port (USB-JTAG S3/C3/C6
        //      need only an RTS pulse; classic bridges need the full sequence)
        //   3) run-app command via the ROM bootloader as a last resort
        async function resetIntoApp() {
            espLoaderTerminal.writeLine("Attempting to reset device into app mode...");

            if (espLoader) {
                try {
                    await espLoader.after('hard_reset');
                    espLoaderTerminal.writeLine("Hardware reset (DTR/RTS) sent.");
                    await new Promise(resolve => setTimeout(resolve, 300));
                    return true;
                } catch (resetError) {
                    espLoaderTerminal.writeLine(`Note: esptool hardware reset failed (${resetError.message}); falling back.`);
                }
            }

            try {
                if (normalSerialPort && typeof normalSerialPort.setSignals === 'function') {
                    let usbInfo = null;
                    try {
                        usbInfo = (typeof normalSerialPort.getInfo === 'function') ? normalSerialPort.getInfo() : null;
                    } catch (_) { }
                    // ESP32-S2/S3/C3/C6 native USB is USB-JTAG: no DTR/RTS
                    // lines exist, so a single RTS pulse triggers the reset.
                    const isEspressifUsb = !!(usbInfo && usbInfo.usbVendorId === 0x303a);
                    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

                    if (isEspressifUsb) {
                        espLoaderTerminal.writeLine("Sending USB-JTAG reset pulse (RTS)...");
                        await normalSerialPort.setSignals({ dataTerminalReady: false, requestToSend: true });
                        await wait(200);
                        await normalSerialPort.setSignals({ dataTerminalReady: false, requestToSend: false });
                    } else {
                        espLoaderTerminal.writeLine("Sending classic reset pulse (DTR/RTS)...");
                        await normalSerialPort.setSignals({ dataTerminalReady: false, requestToSend: true });
                        await wait(120);
                        await normalSerialPort.setSignals({ dataTerminalReady: false, requestToSend: false });
                        await wait(120);
                        await normalSerialPort.setSignals({ dataTerminalReady: true, requestToSend: false });
                        await wait(120);
                        await normalSerialPort.setSignals({ dataTerminalReady: false, requestToSend: false });
                    }
                    await wait(200);
                    return true;
                }
            } catch (signalError) {
                espLoaderTerminal.writeLine(`Note: manual reset pulse failed (${signalError.message}); falling back.`);
            }

            if (espLoader) {
                try {
                    espLoaderTerminal.writeLine("Sending run-app command via ROM bootloader...");
                    await espLoader.after('soft_reset');
                    return true;
                } catch (resetError) {
                    espLoaderTerminal.writeLine(`Note: ROM reset failed (${resetError.message}).`);
                }
            }

            espLoaderTerminal.writeLine("Automatic reset did not succeed. If the device did not restart, press the physical RESET button on the board.");
            return false;
        }

        async function resetDevice() {
            if (!connected || !espLoader) {
                espLoaderTerminal.writeLine("Not connected to a device");
                return;
            }
            if (resetBtn) resetBtn.disabled = true;

            try {
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-flashing"></span> Resetting...`;
                updateStatusIndicator('flashing', 'Resetting...', '');

                const resetOk = await resetIntoApp();
                espLoaderTerminal.writeLine(resetOk ? "Reset complete. Device should boot into GhostESP." : "Reset finished (manual reset may be needed).");

                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-connected"></span> Device reset initiated`;
                updateStatusIndicator('success', 'Reset initiated', 'Device should restart');

                setTimeout(() => {
                    connected = false;
                    updateButtonStates();
                    if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-disconnected"></span> Reset attempted, likely disconnected`;
                    updateStatusIndicator('disconnected', 'Disconnected', 'Device reset attempted');
                }, 1000);

            } catch (error) {
                console.error("Reset failed:", error);
                espLoaderTerminal.writeLine(`Note: Reset failed: ${error.message}. Manual reset may be required.`);
                if (chipInfoElem) chipInfoElem.innerHTML = `<span class="status-indicator status-warning"></span> Reset command failed`;
                updateStatusIndicator('error', 'Reset Failed', error.message);
                if (resetBtn) resetBtn.disabled = !connected;
            }
        }

        // --- GhostESP Functions ---

        function populateAssets(assets, parentElement, fileExtension, filterChip, filterBrand) {
            let foundFiles = false;
            if (!assets || assets.length === 0) {
                return false;
            }

            // Build list of allowed builds based on brand filter
            let allowedBuilds = null;
            if (filterBrand && brandToFirmware[filterBrand]) {
                allowedBuilds = new Set(brandToFirmware[filterBrand]);
            }

            assets.forEach(asset => {
                if (asset.name.endsWith(fileExtension)) {
                    // Filter by brand if specified
                    if (allowedBuilds && !allowedBuilds.has(asset.name)) {
                        return;
                    }

                    // Filter by chip if specified (and no brand filter)
                    if (filterChip && !filterBrand) {
                        const assetTarget = ghostEspZipToTarget[asset.name];
                        const mappedChip = ghostEspChipMapping[assetTarget];
                        if (mappedChip !== filterChip) {
                            return;
                        }
                    }

                    if (asset.name === "esp32-generic.zip") {
                        if (!filterBrand || filterBrand === 'Generic') {
                            const option1 = document.createElement('option');
                            option1.value = asset.browser_download_url;
                            option1.dataset.assetName = asset.name;
                            option1.textContent = "Generic ESP32";
                            parentElement.appendChild(option1);
                        }

                        if (!filterBrand || filterBrand === 'TheWiredHatters') {
                            const option2 = document.createElement('option');
                            option2.value = asset.browser_download_url;
                            option2.dataset.assetName = asset.name;
                            option2.textContent = "FlipperHub Rocket";
                            parentElement.appendChild(option2);
                        }

                        foundFiles = true;
                        return;
                    }

                    if (asset.name === "CYD2USB2.4Inch.zip") {
                        const option1 = document.createElement('option');
                        option1.value = asset.browser_download_url;
                        option1.dataset.assetName = asset.name;
                        option1.textContent = "CYD 2.4 Inch USB (ESP32)";
                        parentElement.appendChild(option1);

                        const option2 = document.createElement('option');
                        option2.value = asset.browser_download_url;
                        option2.dataset.assetName = asset.name;
                        option2.textContent = "Rabbit Labs' Phantom";
                        parentElement.appendChild(option2);

                        foundFiles = true;
                        return;
                    }

                    foundFiles = true;
                    const option = document.createElement('option');
                    option.value = asset.browser_download_url;
                    option.dataset.assetName = asset.name;
                    option.textContent = ghostEspNiceNames[asset.name] || asset.name;
                    parentElement.appendChild(option);
                }
            });
            return foundFiles;
        }

        async function populateGhostEspDropdown(owner, repo, fileExtension = '.zip', filterChip = null, filterBrand = null) {
            const selectElement = ghostEspVariantSelect;
            if (!selectElement) {
                console.error('GhostESP select element not found');
                return;
            }

            const requestId = ++ghostEspPopulateRequestId;
            selectElement.innerHTML = `<option value="">Select a build...</option>`;
            selectElement.disabled = true;

            try {
                await populateGhostEspFromGitHub(selectElement, owner, repo, fileExtension, filterChip, filterBrand, requestId);

                if (requestId !== ghostEspPopulateRequestId) {
                    return;
                }
            } catch (error) {
                console.error(`Error fetching ${repo} data:`, error);
                espLoaderTerminal.writeLine(`Failed to fetch ${repo} list: ${error.message}`);
                selectElement.innerHTML = `<option value="">Error loading options</option>`;
            }
        }

        

        async function populateGhostEspFromGitHub(selectElement, owner, repo, fileExtension, filterChip, filterBrand, requestId) {
            if (!ghostEspStableReleases || !ghostEspPrereleases) {
                const apiUrl = `https://api.github.com/repos/${owner}/${repo}/releases?per_page=100`;
                espLoaderTerminal.writeLine(`Fetching releases from ${owner}/${repo}...`);

                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = `Fetching releases from GitHub...`;
                    ghostEspStatusElem.className = 'form-text mt-2 loading';
                }

                const releases = await fetchGhostEspReleases(apiUrl);
                if (requestId !== ghostEspPopulateRequestId) return;
                if (!releases || releases.length === 0) {
                    espLoaderTerminal.writeLine(`No releases found for ${owner}/${repo}.`);
                    selectElement.innerHTML = `<option value="">No releases found</option>`;
                    return;
                }

                for (const release of releases) {
                    if (!release.prerelease && !ghostEspStableReleases) {
                        ghostEspStableReleases = release;
                    }
                    if (release.prerelease && !ghostEspPrereleases) {
                        ghostEspPrereleases = release;
                    }
                    if (ghostEspStableReleases && ghostEspPrereleases) break;
                }
            }

            if (requestId !== ghostEspPopulateRequestId) return;

            const targetRelease = ghostEspReleaseType === 'stable' ? ghostEspStableReleases : ghostEspPrereleases;

            if (targetRelease) {
                if (populateAssets(targetRelease.assets, selectElement, fileExtension, filterChip, filterBrand)) {
                    selectElement.disabled = false;
                    espLoaderTerminal.writeLine(`Loaded ${ghostEspReleaseType} release from GitHub: ${targetRelease.tag_name}`);
                    if (ghostEspStatusElem) {
                        ghostEspStatusElem.textContent = `GitHub ${ghostEspReleaseType}: ${targetRelease.tag_name}`;
                        ghostEspStatusElem.className = 'form-text text-success mt-2 success';
                    }
                    if (!applySelectedFirmwareMatch()) {
                        applyBuildTemplateMatch();
                    }
                } else {
                    espLoaderTerminal.writeLine(`${ghostEspReleaseType} release ${targetRelease.tag_name} found, but no matching assets.`);
                    selectElement.innerHTML = `<option value="">No matching assets found</option>`;
                }
            } else {
                espLoaderTerminal.writeLine(`No ${ghostEspReleaseType} release found for ${owner}/${repo}.`);
                selectElement.innerHTML = `<option value="">No ${ghostEspReleaseType} release found</option>`;
            }
        }

        async function fetchGhostEspReleases(apiUrl) {
            try {
                return await fetchJson(apiUrl, 'GitHub API');
            } catch (error) {
                console.warn('Direct GitHub release fetch failed, retrying through proxy:', error);
                espLoaderTerminal.writeLine(`Direct GitHub release fetch failed (${error.message}); retrying through proxy...`);
                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = 'GitHub rate limit hit. Retrying through proxy...';
                    ghostEspStatusElem.className = 'form-text mt-2 loading';
                }
                try {
                    return await fetchJson(GHOST_ESP_API_PROXY_BASE + encodeURIComponent(apiUrl), 'GitHub proxy');
                } catch (proxyError) {
                    console.warn('GitHub proxy failed, retrying through Netlify function:', proxyError);
                    espLoaderTerminal.writeLine(`GitHub proxy unavailable (${proxyError.message}); trying first-party fallback...`);
                    return await fetchJson(
                        `${ghostEspApiProxyBaseUrl()}?owner=${GHOST_ESP_OWNER}&repo=${GHOST_ESP_REPO}&list=1`,
                        'Netlify GitHub fallback'
                    );
                }
            }
        }

        function ghostEspApiProxyBaseUrl() {
            const proxyPath = '/.netlify/functions/github-release';
            if (typeof location !== 'undefined' && location.protocol && location.protocol.startsWith('http')) {
                return `${location.origin}${proxyPath}`;
            }
            return `https://ghostesp.net${proxyPath}`;
        }

        async function fetchJson(url, sourceLabel) {
            const response = await fetch(url, {
                headers: { Accept: 'application/vnd.github+json' }
            });
            if (!response.ok) {
                throw new Error(`${sourceLabel} Error: ${response.status} ${response.statusText}`);
            }
            return await response.json();
        }

        function detectAppPartitionOffset(partitionTableBuffer) {
            try {
                const view = new DataView(partitionTableBuffer);
                const appEntries = [];
                for (let off = 0; off + 32 <= view.byteLength; off += 32) {
                    const magic = view.getUint16(off, true);
                    if (magic !== 0x50AA) {
                        if (magic === 0xEBEB) break; // MD5 checksum entry marks end of table
                        continue;
                    }
                    const type = view.getUint8(off + 2);
                    const subtype = view.getUint8(off + 3);
                    const partOffset = view.getUint32(off + 4, true);
                    const size = view.getUint32(off + 8, true);
                    if (type === 0x00) { // app partition
                        appEntries.push({ subtype, offset: partOffset, size });
                    }
                }
                if (appEntries.length === 0) return null;
                // The main flashable app is the largest app-type partition. Some boards
                // (e.g. Banshee C5) also carry a small unrelated ota_0-labeled partition
                // for a self-update image alongside a bigger factory app, so partition
                // size -- not subtype -- has to pick the primary slot; subtype only
                // breaks ties between same-size candidates (OTA A/B pairs).
                const maxSize = Math.max(...appEntries.map(e => e.size));
                const candidates = appEntries.filter(e => e.size === maxSize);
                // The factory slot wins when present: CI (scripts/partition_table.py)
                // bases the release image at the factory offset, and the P4 bundle's
                // embedded C6 payload is positioned relative to it. Preferring ota_0
                // here put the app address at ota_0 on tables where factory and the
                // OTA slots are all the same size.
                const factory = candidates.find(e => e.subtype === 0x00);
                if (factory) return factory.offset;
                const ota0 = candidates.find(e => e.subtype === 0x10);
                if (ota0) return ota0.offset;
                candidates.sort((a, b) => a.offset - b.offset);
                return candidates[0].offset;
            } catch (e) {
                return null;
            }
        }

        function detectPartitionByLabel(partitionTableBuffer, wantedLabel) {
            try {
                const view = new DataView(partitionTableBuffer);
                for (let off = 0; off + 32 <= view.byteLength; off += 32) {
                    if (view.getUint16(off, true) !== 0x50AA) continue;
                    const labelBytes = new Uint8Array(partitionTableBuffer, off + 12, 16);
                    const label = new TextDecoder().decode(labelBytes).replace(/\0.*$/, '');
                    if (label === wantedLabel) {
                        return {
                            offset: view.getUint32(off + 4, true),
                            size: view.getUint32(off + 8, true)
                        };
                    }
                }
            } catch (_) {
                // A malformed/nonstandard table is handled by the normal file checks.
            }
            return null;
        }

        // Parse the ESP image header baked into bootloader.bin so the flasher
        // uses the exact flash mode/freq/size the firmware was compiled with.
        // esptool-js re-stamps these fields into the image headers at write time
        // WITHOUT recomputing each image's SHA-256, so flashing with a wrong
        // size/freq both breaks the bootloader's per-boot image check AND (for a
        // too-small size) hides partitions past that size. The binary is the
        // source of truth, which makes this self-correcting for every board.
        function detectFlashParamsFromImage(imageBuffer) {
            try {
                if (!imageBuffer || imageBuffer.byteLength < 4) return null;
                const view = new DataView(imageBuffer);
                if (view.getUint8(0) !== 0xE9) return null; // not an ESP image
                const MODE = { 0: 'qio', 1: 'qout', 2: 'dio', 3: 'dout' };
                const SIZE = { 0: '1MB', 1: '2MB', 2: '4MB', 3: '8MB', 4: '16MB', 5: '32MB', 6: '64MB', 7: '128MB' };
                const SPEED = { 0: '40m', 1: '26m', 2: '20m', 0xf: '80m' };
                const modeByte = view.getUint8(2);
                const sizeFreq = view.getUint8(3);
                return {
                    mode: MODE[modeByte],
                    freq: SPEED[sizeFreq & 0x0F],
                    size: SIZE[(sizeFreq >> 4) & 0x0F]
                };
            } catch (e) {
                return null;
            }
        }

        // Apply detected params to the UI selects (step-2 + step-3 mirrors),
        // only touching values whose option actually exists so an unusual build
        // (e.g. 32MB) degrades gracefully. Returns the set of keys applied.
        function applyDetectedFlashParams(params) {
            const applied = new Set();
            if (!params) return applied;
            const selects = [
                ['mode', flashModeSelect, 'flashMode3'],
                ['freq', flashFreqSelect, 'flashFreq3'],
                ['size', flashSizeSelect, 'flashSize3']
            ];
            for (const [key, primary, mirrorId] of selects) {
                const value = params[key];
                if (!value || !primary) continue;
                if (!Array.from(primary.options).some(o => o.value === value)) continue;
                primary.value = value;
                applied.add(key);
                const mirror = getElementById(mirrorId, { optional: true });
                if (mirror) mirror.value = value;
            }
            if (applied.size > 0) {
                espLoaderTerminal.writeLine(
                    `Detected flash params from bootloader image: ` +
                    `${params.size || '—'} / ${params.freq || '—'} / ${params.mode || '—'}.`
                );
                updateFlashSummary();
            }
            return applied;
        }

        async function loadGhostEspZip(optionValue) {
            if (!optionValue) {
                extractedGhostEspFiles = null;
                updateBinaryTypeIndicators();
                updateFlashSummary();
                updateButtonStates();
                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = 'Select a variant to begin loading firmware files.';
                    ghostEspStatusElem.className = 'form-text text-muted mt-2';
                }
                return;
            }

            const selectedOption = Array.from(ghostEspVariantSelect?.options || [])
                .find(option => option.value === optionValue);
            const selectedAssetName = selectedOption?.dataset.assetName;
            const banshee8MBProfile = selectedAssetName === 'Banshee_C5.zip' ||
                selectedAssetName === 'Banshee_Lite_C5.zip' ||
                selectedAssetName === 'Banshee_Lite_S3.zip';
            if (banshee8MBProfile && flashSizeSelect) {
                flashSizeSelect.value = '8MB';
                const step3FlashSize = getElementById('flashSize3');
                if (step3FlashSize) step3FlashSize.value = '8MB';
                espLoaderTerminal.writeLine(`${selectedAssetName.replace(/\.zip$/i, '')} profile selected: using 8MB flash size.`);
            }

            if (ghostEspVariantSelect) ghostEspVariantSelect.disabled = true;
            extractedGhostEspFiles = null;

            try {
                let zipBlob;
                zipBlob = await fetchGhostEspFromGitHub(optionValue);

                if (!zipBlob || zipBlob.size === 0) {
                    throw new Error("Downloaded ZIP file is empty or fetch returned nothing.");
                }

                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = 'Download complete. Extracting files...';
                    ghostEspStatusElem.className = 'form-text mt-2 loading';
                }

                espLoaderTerminal.writeLine(`Downloaded ${Math.round(zipBlob.size / 1024)} KB ZIP. Extracting...`);

                const zip = await JSZip.loadAsync(zipBlob);

                const filesToExtract = {
                    app: { name: 'Ghost_ESP_IDF.bin', data: null, elem: appFileInfoElem, addressInput: appAddressInput, type: 'Application' },
                    bootloader: { name: 'bootloader.bin', data: null, elem: bootloaderFileInfoElem, addressInput: bootloaderAddressInput, type: 'Bootloader' },
                    partition: { name: 'partition-table.bin', data: null, elem: partitionFileInfoElem, addressInput: partitionAddressInput, type: 'Partition' }
                };

                let foundCount = 0;
                let foundFilesLog = [];

                for (const key in filesToExtract) {
                    const target = filesToExtract[key];

                    let fileEntry = zip.file(target.name);

                    if (!fileEntry) {
                        if (key === 'app') {
                            fileEntry = zip.file('firmware.bin');
                            if (fileEntry) target.name = 'firmware.bin';
                        } else if (key === 'partition') {
                            fileEntry = zip.file('partitions.bin');
                            if (fileEntry) target.name = 'partitions.bin';
                        }
                    }

                    if (fileEntry) {
                        target.data = await fileEntry.async("arraybuffer");
                        const fileSizeKB = Math.round(target.data.byteLength / 1024);
                        if (target.elem) {
                            target.elem.textContent = `${target.name} [Auto-Loaded] (${fileSizeKB} KB)`;
                        }
                        foundFilesLog.push(target.name);
                        foundCount++;
                    } else {
                        if (target.elem) {
                            target.elem.textContent = `${target.name} [Not Found]`;
                        }
                    }
                }

                if (filesToExtract.partition.data && filesToExtract.app.data && filesToExtract.app.addressInput) {
                    const detectedAppOffset = detectAppPartitionOffset(filesToExtract.partition.data);
                    if (detectedAppOffset !== null) {
                        const currentAppAddress = parseInt(filesToExtract.app.addressInput.value, 16);
                        if (detectedAppOffset !== currentAppAddress) {
                            espLoaderTerminal.writeLine(`Partition table specifies app offset 0x${detectedAppOffset.toString(16)} (was defaulting to 0x${currentAppAddress.toString(16)}). Correcting app flash address.`);
                            filesToExtract.app.addressInput.value = '0x' + detectedAppOffset.toString(16);
                        }
                    }

                    // P4 factory ZIPs intentionally contain only three flashable
                    // files. firmware.bin is a sparse image: the P4 app starts at
                    // the detected app offset and the C6 ESP-Hosted peer image is
                    // stored at the partition table's slave_fw offset. Refuse a
                    // truncated bundle so it can never flash a host without its C6.
                    if (selectedDevice === 'ESP32-P4') {
                        const slavePartition = detectPartitionByLabel(filesToExtract.partition.data, 'slave_fw');
                        const appOffset = parseInt(filesToExtract.app.addressInput.value, 16);
                        if (!slavePartition) {
                            throw new Error('P4 partition table has no slave_fw partition; refusing to flash without the embedded C6 peer image.');
                        }
                        const relativeSlaveOffset = slavePartition.offset - appOffset;
                        const appBytes = new Uint8Array(filesToExtract.app.data);
                        if (relativeSlaveOffset < 0 || appBytes.length <= relativeSlaveOffset || appBytes[relativeSlaveOffset] !== 0xE9) {
                            throw new Error(`P4 firmware bundle is missing its embedded C6 peer image (expected slave_fw at 0x${slavePartition.offset.toString(16)}).`);
                        }
                        espLoaderTerminal.writeLine(`Verified P4 bundle: embedded C6 peer image reaches slave_fw at 0x${slavePartition.offset.toString(16)}.`);
                    }
                }

                if (foundCount > 0) {
                    extractedGhostEspFiles = filesToExtract;

                    // Authoritative: read flash mode/freq/size straight from the
                    // bootloader image header baked in at build time.
                    const detectedParams = detectFlashParamsFromImage(filesToExtract.bootloader?.data);
                    const detectedApplied = applyDetectedFlashParams(detectedParams);

                    // Fallback: only if the image header didn't yield a size do we
                    // bump the size select from the highest address+length of all files.
                    if (!detectedApplied.has('size')) {
                        const requiredEnd = Object.values(filesToExtract).reduce((largestEnd, fileInfo) => {
                            if (!fileInfo.data) return largestEnd;
                            const address = parseInt(fileInfo.addressInput.value, 16);
                            return Math.max(largestEnd, address + fileInfo.data.byteLength);
                        }, 0);
                        const selectedFlashBytes = parseInt(flashSizeSelect?.value || '0', 10) * 1024 * 1024;
                        if (requiredEnd > selectedFlashBytes && flashSizeSelect) {
                            const fittingOption = Array.from(flashSizeSelect.options).find(option => {
                                const optionBytes = parseInt(option.value, 10) * 1024 * 1024;
                                return optionBytes >= requiredEnd;
                            });
                            if (fittingOption) {
                                flashSizeSelect.value = fittingOption.value;
                                const step3FlashSize = getElementById('flashSize3');
                                if (step3FlashSize) step3FlashSize.value = fittingOption.value;
                                espLoaderTerminal.writeLine(`Firmware requires at least ${(requiredEnd / 1024 / 1024).toFixed(2)}MB; using ${fittingOption.value} flash size.`);
                            }
                        }
                    }
                    espLoaderTerminal.writeLine("Extraction complete. Files ready.");
                    if (ghostEspStatusElem) {
                        ghostEspStatusElem.textContent = `Loaded: ${foundFilesLog.join(', ')}`;
                        ghostEspStatusElem.className = 'form-text text-success mt-2 success';
                    }
                    updateBinaryTypeIndicators();
                    updateFlashSummary();
                } else {
                    clearExtractedData();
                    updateFlashSummary();
                    if (ghostEspStatusElem) {
                        ghostEspStatusElem.textContent = 'Error: No required .bin files found in ZIP.';
                        ghostEspStatusElem.className = 'form-text text-danger mt-2 error';
                    }
                    throw new Error("No required .bin files found in the downloaded ZIP.");
                }

            } catch (error) {
                console.error("Error loading or extracting GhostESP ZIP:", error);
                espLoaderTerminal.writeLine(`Error processing GhostESP ZIP: ${error.message}`);
                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = `Error: ${error.message}`;
                    ghostEspStatusElem.className = 'form-text text-danger mt-2 error';
                }
                extractedGhostEspFiles = null;
                if (appFileInfoElem) appFileInfoElem.textContent = 'ZIP Load Failed';
                if (bootloaderFileInfoElem) bootloaderFileInfoElem.textContent = 'ZIP Load Failed';
                if (partitionFileInfoElem) partitionFileInfoElem.textContent = 'ZIP Load Failed';
                document.querySelectorAll('.flasher-file-drop.file-uploaded').forEach(el => el.classList.remove('file-uploaded'));
                updateBinaryTypeIndicators();
            } finally {
                if (ghostEspVariantSelect) ghostEspVariantSelect.disabled = false;
                updateButtonStates();
            }
        }

        async function fetchGhostEspFromGitHub(zipUrl) {
            if (ghostEspStatusElem) {
                ghostEspStatusElem.textContent = 'Fetching ZIP from GitHub...';
                ghostEspStatusElem.className = 'form-text mt-2 loading';
            }

            espLoaderTerminal.writeLine(`Fetching GhostESP firmware from ${zipUrl}...`);

            const MAX_ATTEMPTS = 3;
            for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
                try {
                    const proxyUrl = GHOST_ESP_ZIP_PROXY_BASE + encodeURIComponent(zipUrl);
                    const response = await fetch(proxyUrl);
                    if (!response.ok) {
                        throw new Error(`Fetch failed: ${response.status} ${response.statusText}`);
                    }
                    const blob = await response.blob();
                    if (blob.size === 0) {
                        throw new Error('Proxy returned an empty response.');
                    }
                    return blob;
                } catch (error) {
                    const lastAttempt = attempt === MAX_ATTEMPTS;
                    console.warn(`ZIP proxy attempt ${attempt}/${MAX_ATTEMPTS} failed:`, error);
                    espLoaderTerminal.writeLine(
                        `ZIP proxy attempt ${attempt}/${MAX_ATTEMPTS} failed (${error.message})${lastAttempt ? '' : '; retrying...'}`
                    );
                    if (lastAttempt) break;
                    await new Promise(resolve => setTimeout(resolve, attempt * 1000));
                }
            }

            espLoaderTerminal.writeLine('ZIP proxy unavailable; trying first-party fallback proxy...');
            return await fetchGhostEspViaAppProxy(zipUrl);
        }

        function ghostEspProxyBaseUrl() {
            const proxyPath = '/.netlify/functions/app-proxy';
            if (typeof location !== 'undefined' && location.protocol && location.protocol.startsWith('http')) {
                return `${location.origin}${proxyPath}`;
            }
            return `https://ghostesp.net${proxyPath}`;
        }

        function decodeBase64ToBytes(base64) {
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i);
            }
            return bytes;
        }

        async function fetchGhostEspViaAppProxy(zipUrl) {
            const proxyBase = `${ghostEspProxyBaseUrl()}?url=${encodeURIComponent(zipUrl)}`;
            const chunkSize = 512 * 1024;
            const chunks = [];
            let received = 0;
            let total = 0;

            const metaResponse = await fetch(proxyBase);
            if (!metaResponse.ok) {
                throw new Error(`Fallback proxy unavailable (HTTP ${metaResponse.status}).`);
            }
            const meta = await metaResponse.json();
            if (!meta || !meta.ok) {
                throw new Error((meta && meta.message) || 'Fallback proxy returned no metadata.');
            }
            total = meta.total || 0;

            while (true) {
                let part;
                let attempts = 0;
                while (true) {
                    try {
                        const partResponse = await fetch(`${proxyBase}&start=${received}&length=${chunkSize}`);
                        if (!partResponse.ok) throw new Error(`HTTP ${partResponse.status}`);
                        part = await partResponse.json();
                        if (!part || !part.ok || !part.data) throw new Error('Bad chunk response.');
                        break;
                    } catch (error) {
                        attempts++;
                        if (attempts >= 3) throw new Error(`Fallback proxy download stalled (${error.message}).`);
                        await new Promise(resolve => setTimeout(resolve, 500 * attempts));
                    }
                }

                const bytes = decodeBase64ToBytes(part.data);
                chunks.push(bytes);
                received += bytes.length;

                if (received % (4 * 1024 * 1024) < chunkSize) {
                    espLoaderTerminal.writeLine(`Fallback download: ${Math.round(received / 1024 / 1024)} MB${total ? ` / ${Math.round(total / 1024 / 1024)} MB` : ''}`);
                }

                if (total > 0 && received >= total) break;
                if (bytes.length < chunkSize) break;
            }

            const merged = new Uint8Array(received);
            let offset = 0;
            for (const chunk of chunks) {
                merged.set(chunk, offset);
                offset += chunk.length;
            }
            return new Blob([merged]);
        }

        // --- UI Functions ---

        function updateButtonStates() {
            if (connectBtn) connectBtn.disabled = connected;
            if (disconnectBtn) disconnectBtn.disabled = !connected;

            const canFlash = connected && hasFirmwareFilesSelected();
            if (flashBtn) flashBtn.disabled = !canFlash;
            if (eraseBtn) eraseBtn.disabled = !connected;
            if (resetBtn) resetBtn.disabled = !connected;

            setContinueToStep2Blocked(!connected);
            updateConnectButtonLabel();
            if (continueToStep3Btn) continueToStep3Btn.disabled = !connected || !hasFirmwareFilesSelected();
        }

        function hasFirmwareFilesSelected() {
            if (selectedFirmwareMethod === 'download') {
                return extractedGhostEspFiles &&
                    (extractedGhostEspFiles.app.data ||
                        extractedGhostEspFiles.bootloader.data ||
                        extractedGhostEspFiles.partition.data);
            } else if (selectedFirmwareMethod === 'manual') {
                return (appFileInput?.files?.length > 0) ||
                    (bootloaderFileInput?.files?.length > 0) ||
                    (partitionFileInput?.files?.length > 0);
            }
            return false;
        }

        function updateFlashSummary() {
            if (!flashSummaryElem) return;
            flashSummaryElem.innerHTML = '';
            flashSummaryElem.classList.add('flash-summary-box');
            let hasBinaries = false;
            const addSummaryItem = (icon, text) => {
                flashSummaryElem.innerHTML += `<div class="summary-item"><i class="bi ${icon} me-2"></i> ${text}</div>`;
            };

            if (selectedFirmwareMethod === 'download' && extractedGhostEspFiles) {
                if (extractedGhostEspFiles.app.data) {
                    const address = extractedGhostEspFiles.app.addressInput.value;
                    addSummaryItem('bi-file-earmark-binary', `Application: ${extractedGhostEspFiles.app.name} at ${address} [Auto]`);
                    hasBinaries = true;
                }
                if (extractedGhostEspFiles.bootloader.data) {
                    const address = extractedGhostEspFiles.bootloader.addressInput.value;
                    addSummaryItem('bi-hdd-network', `Bootloader: ${extractedGhostEspFiles.bootloader.name} at ${address} [Auto]`);
                    hasBinaries = true;
                }
                if (extractedGhostEspFiles.partition.data) {
                    const address = extractedGhostEspFiles.partition.addressInput.value;
                    addSummaryItem('bi-table', `Partition Table: ${extractedGhostEspFiles.partition.name} at ${address} [Auto]`);
                    hasBinaries = true;
                }
            } else if (selectedFirmwareMethod === 'manual') {
                if (appFileInput?.files?.length > 0) {
                    const file = appFileInput.files[0];
                    const address = appAddressInput.value;
                    addSummaryItem('bi-file-earmark-binary', `Application: ${file.name} at ${address}`);
                    hasBinaries = true;
                }
                if (bootloaderFileInput?.files?.length > 0) {
                    const file = bootloaderFileInput.files[0];
                    const address = bootloaderAddressInput.value;
                    addSummaryItem('bi-hdd-network', `Bootloader: ${file.name} at ${address}`);
                    hasBinaries = true;
                }
                if (partitionFileInput?.files?.length > 0) {
                    const file = partitionFileInput.files[0];
                    const address = partitionAddressInput.value;
                    addSummaryItem('bi-table', `Partition Table: ${file.name} at ${address}`);
                    hasBinaries = true;
                }
            }

            if (!hasBinaries) {
                flashSummaryElem.innerHTML = '<div class="summary-item text-warning"><i class="bi bi-exclamation-triangle me-2"></i> Select method and provide firmware</div>';
                if (flashBtn) flashBtn.disabled = true;
            } else {
                if (flashBtn) flashBtn.disabled = !connected;
            }

            if (flashModeSelect && flashFreqSelect && flashSizeSelect) {
                addSummaryItem('bi-gear', `Settings: ${flashModeSelect.value.toUpperCase()}, ${flashFreqSelect.value}, ${flashSizeSelect.value}, ${getSelectedBaudrate()} baud`);
            }
            if (eraseAllCheckbox && eraseAllCheckbox.checked) {
                addSummaryItem('bi-eraser-fill text-warning', '<strong>Erase all flash before programming</strong>');
            }
            updateButtonStates();
        }

        function updateBinaryTypeIndicators() {
            document.querySelectorAll('.file-badge').forEach(badge => badge.remove());

            let hasApp = false, hasBootloader = false, hasPartition = false;

            if (selectedFirmwareMethod === 'download' && extractedGhostEspFiles) {
                hasApp = !!extractedGhostEspFiles.app.data;
                hasBootloader = !!extractedGhostEspFiles.bootloader.data;
                hasPartition = !!extractedGhostEspFiles.partition.data;
            } else if (selectedFirmwareMethod === 'manual') {
                hasApp = appFileInput?.files?.length > 0;
                hasBootloader = bootloaderFileInput?.files?.length > 0;
                hasPartition = partitionFileInput?.files?.length > 0;
            }

            if (hasApp) {
                const appButton = document.querySelector('[data-binary="app"]');
                appButton?.insertAdjacentHTML('beforeend', '<span class="file-badge"></span>');
            }
            if (hasBootloader) {
                const bootloaderButton = document.querySelector('[data-binary="bootloader"]');
                bootloaderButton?.insertAdjacentHTML('beforeend', '<span class="file-badge"></span>');
            }
            if (hasPartition) {
                const partitionButton = document.querySelector('[data-binary="partition"]');
                partitionButton?.insertAdjacentHTML('beforeend', '<span class="file-badge"></span>');
            }
        }

        function selectFirmwareMethod(method) {
            selectedFirmwareMethod = method;

            if (choiceDownloadCard) choiceDownloadCard.classList.toggle('active', method === 'download');
            if (choiceManualCard) choiceManualCard.classList.toggle('active', method === 'manual');

            if (downloadOptionsContainer) downloadOptionsContainer.classList.toggle('d-none', method !== 'download');
            if (manualUploadContainer) manualUploadContainer.classList.toggle('d-none', method !== 'manual');

            if (method === 'download') {
                clearManualInputs();
                if (ghostEspStatusElem) {
                    ghostEspStatusElem.textContent = 'Select a variant to begin loading firmware files.';
                    ghostEspStatusElem.className = 'form-text text-muted mt-2';
                }
                populateGhostEspDropdown(GHOST_ESP_OWNER, GHOST_ESP_REPO, '.zip', selectedDevice, selectedBrand)
                    .catch(err => {
                        console.error('Error populating GhostESP dropdown:', err);
                        if (ghostEspStatusElem) {
                            ghostEspStatusElem.textContent = 'Error loading variants.';
                            ghostEspStatusElem.className = 'form-text text-danger mt-2 error';
                        }
                    });
            } else if (method === 'manual') {
                clearExtractedData();
                const appToggle = document.querySelector('[data-binary="app"]');
                if (appToggle) appToggle.click();
            }

            updateFlashSummary();
            updateButtonStates();
        }

        function clearExtractedData() {
            if (extractedGhostEspFiles) {
                extractedGhostEspFiles = null;
                if (appFileInfoElem?.textContent.includes('[Auto-Loaded]')) appFileInfoElem.textContent = 'No file selected';
                if (bootloaderFileInfoElem?.textContent.includes('[Auto-Loaded]')) bootloaderFileInfoElem.textContent = 'No file selected';
                if (partitionFileInfoElem?.textContent.includes('[Auto-Loaded]')) partitionFileInfoElem.textContent = 'No file selected';
                document.querySelectorAll('.flasher-file-drop.file-uploaded').forEach(el => el.classList.remove('file-uploaded'));
                updateBinaryTypeIndicators();
                espLoaderTerminal.writeLine("Cleared auto-loaded GhostESP files.");
            }
        }

        function clearManualInputs() {
            if (appFileInput) appFileInput.value = '';
            if (bootloaderFileInput) bootloaderFileInput.value = '';
            if (partitionFileInput) partitionFileInput.value = '';
            if (appFileInfoElem) appFileInfoElem.textContent = 'No file selected';
            if (bootloaderFileInfoElem) bootloaderFileInfoElem.textContent = 'No file selected';
            if (partitionFileInfoElem) partitionFileInfoElem.textContent = 'No file selected';
            document.querySelectorAll('.flasher-file-drop.file-uploaded').forEach(el => el.classList.remove('file-uploaded'));
            updateBinaryTypeIndicators();
        }

        // --- File Input Setup ---

        function setupFileInputHandling(dropZone, fileInput, infoElement) {
            if (!dropZone || !fileInput || !infoElement) {
                console.error("Missing elements for file input handling:", fileInput?.id);
                return;
            }

            const updateDisplay = (file) => {
                const fileSizeKB = Math.round(file.size / 1024);
                infoElement.textContent = `${file.name} (${fileSizeKB} KB)`;
                const uploadLabel = dropZone.querySelector('span');
                if (uploadLabel) {
                    uploadLabel.innerHTML = `<i class="bi bi-file-earmark-check"></i> ${file.name}`;
                }
                dropZone.classList.add('file-uploaded');
                updateBinaryTypeIndicators();
                updateButtonStates();
            };

            fileInput.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (file) {
                    updateDisplay(file);
                }
            });

            dropZone.addEventListener('click', () => {
                fileInput.click();
            });

            dropZone.addEventListener('dragover', (event) => {
                event.stopPropagation();
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
                dropZone.classList.add('drag-over');
            });

            dropZone.addEventListener('dragleave', (event) => {
                event.stopPropagation();
                event.preventDefault();
                dropZone.classList.remove('drag-over');
            });

            dropZone.addEventListener('drop', e => {
                e.preventDefault();
                e.stopPropagation();
                dropZone.classList.remove('drag-over');
                const files = e.dataTransfer?.files;
                if (!files?.length) return;
                const file = files[0];
                if (!file.name.toLowerCase().endsWith('.bin')) {
                    espLoaderTerminal.writeLine('Only .bin files accepted');
                    return;
                }
                try { fileInput.files = files; } catch (_) { }
                const changeEvent = new Event('change');
                fileInput.dispatchEvent(changeEvent);
            });
        }

        if (appFirmwareSection) {
            const appDropZone = appFirmwareSection.querySelector('.flasher-file-drop');
            setupFileInputHandling(appDropZone, appFileInput, appFileInfoElem);
        }
        if (bootloaderFirmwareSection) {
            const bootloaderDropZone = bootloaderFirmwareSection.querySelector('.flasher-file-drop');
            setupFileInputHandling(bootloaderDropZone, bootloaderFileInput, bootloaderFileInfoElem);
        }
        if (partitionFirmwareSection) {
            const partitionDropZone = partitionFirmwareSection.querySelector('.flasher-file-drop');
            setupFileInputHandling(partitionDropZone, partitionFileInput, partitionFileInfoElem);
        }

        // --- Web Serial Check ---
        // Check the actual API and the secure-context requirement instead of
        // blocking browsers by user-agent. Firefox supports Web Serial on
        // desktop from Firefox 151 onward.
        const webSerialSupported = Boolean(
            window.isSecureContext &&
            navigator.serial &&
            typeof navigator.serial.requestPort === 'function'
        );
        if (!webSerialSupported) {
            const reason = !window.isSecureContext
                ? 'Web Serial requires a secure HTTPS page.'
                : 'Web Serial is unavailable in this browser or context.';
            espLoaderTerminal.writeLine(`${reason} Use a supported desktop browser and try again.`);
            if (connectBtn) connectBtn.disabled = true;
            const webSerialModalElement = getElementById('webSerialModal');
            if (webSerialModalElement && window.bootstrap?.Modal) {
                bootstrap.Modal.getOrCreateInstance(webSerialModalElement).show();
            }
        } else {
            espLoaderTerminal.writeLine("GhostESP Flasher ready. Choose a connection mode first.");
        }

        // --- Initialize ---
        goToStep(1);
        selectFirmwareMethod('download');
    }

    const style = document.createElement('style');
    style.textContent = `
    .file-uploaded {
        border: 2px solid #5bf13d !important;
        background-color: rgba(91, 241, 61, 0.1) !important;
        transition: all 0.3s ease !important;
    }
    .file-uploaded span {
        color: #5bf13d !important;
        font-weight: 500 !important;
    }
    @keyframes pulse-flashing { 0% { opacity: 1; } 50% { opacity: 0.5; } 100% { opacity: 1; } }
    .status-flashing-anim { animation: pulse-flashing 1.5s infinite; }
    .file-badge {
        display: inline-block;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background-color: var(--success-color, #2ecc71);
        margin-left: 8px;
        vertical-align: middle;
        box-shadow: 0 0 5px var(--success-color, #2ecc71);
    }
    `;
    document.head.appendChild(style);

    window.debugFileInputs = function () {
        ['appFile', 'bootloaderFile', 'partitionFile'].forEach(id => {
            const input = document.getElementById(id);
            const info = document.getElementById(id + 'Info');
            console.log(`${id}:`, {
                hasFiles: input?.files?.length > 0,
                fileName: input?.files?.[0]?.name,
                infoText: info?.textContent
            });
        });
    };
});
