/** Only waits for this application's OSC/output cleanup; never controls the game process. */
async function shutdownLivecam(livecam, timeoutMs = 1800) {
  if (!livecam) return;
  let timer;
  try {
    await Promise.race([
      Promise.resolve().then(() => livecam.endSession()),
      new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
    await livecam.dispose();
  }
}

module.exports = { shutdownLivecam };
