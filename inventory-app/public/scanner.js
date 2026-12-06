'use strict';

/*
 * バーコード読み取り。
 * - スマホのカメラで読む(ZXing。必要になったときだけ読み込む)
 * - カメラが使えない場合や、USB/Bluetooth のスキャナーを使う場合は入力欄にコードを入力する
 * window.scanBarcode() は読み取ったコードを返す(キャンセルなら null)。
 */
(function () {
  let zxingLoading = null;

  function loadZXing() {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    if (!zxingLoading) {
      zxingLoading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/vendor/zxing.js';
        script.onload = () => resolve(window.ZXing);
        script.onerror = () => {
          zxingLoading = null;
          reject(new Error('読み取り機能を読み込めませんでした'));
        };
        document.head.appendChild(script);
      });
    }
    return zxingLoading;
  }

  window.scanBarcode = function scanBarcode() {
    const dialog = document.getElementById('scan-dialog');
    const video = document.getElementById('scan-video');
    const status = document.getElementById('scan-status');
    const manualForm = document.getElementById('scan-manual');
    const manualInput = manualForm.elements.code;
    const cancelBtn = document.getElementById('scan-cancel');

    return new Promise((resolve) => {
      let controls = null;
      let done = false;

      const stopCamera = () => {
        if (controls) { try { controls.stop(); } catch { /* 停止済み */ } controls = null; }
        const stream = video.srcObject;
        if (stream) stream.getTracks().forEach((t) => t.stop());
        video.srcObject = null;
      };

      const finish = (code) => {
        if (done) return;
        done = true;
        stopCamera();
        manualForm.reset();
        dialog.removeEventListener('close', onClose);
        if (dialog.open) dialog.close();
        resolve(code);
      };

      const onClose = () => finish(null);
      dialog.addEventListener('close', onClose);
      cancelBtn.onclick = () => finish(null);

      manualForm.onsubmit = (e) => {
        e.preventDefault();
        const code = manualInput.value.trim();
        if (code) finish(code);
      };

      status.textContent = 'カメラを起動しています…';
      dialog.showModal();
      manualInput.focus();

      startCamera();

      async function startCamera() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          status.textContent = 'この端末ではカメラを使えません。コードを入力してください';
          return;
        }
        try {
          const ZXing = await loadZXing();
          if (done) return;
          const reader = new ZXing.BrowserMultiFormatReader();
          controls = await reader.decodeFromConstraints(
            { video: { facingMode: { ideal: 'environment' } }, audio: false },
            video,
            (result) => {
              if (result && !done) {
                if (navigator.vibrate) navigator.vibrate(80);
                finish(result.getText());
              }
            }
          );
          if (done) stopCamera();
          else status.textContent = 'バーコードを枠の中に写してください';
        } catch (err) {
          const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
          status.textContent = denied
            ? 'カメラの使用が許可されていません。コードを入力してください'
            : 'カメラを起動できませんでした。コードを入力してください';
        }
      }
    });
  };
})();
