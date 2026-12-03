// Classic worker so the vendored UMD libraries can load with importScripts; the engine itself is an ES module.
importScripts("../vendor/dicomParser.min.js", "../vendor/openjpegwasm_decode.js");
const engine = import("./engine.js");

onmessage = async ({data}) => {
  const {open, handle} = await engine;
  if (data.type === "open") {
    try {
      const summary = await open(data.entries, (done, total, images) => postMessage({type: "progress", done, total, images}));
      postMessage({type: "opened", summary});
    } catch (error) { postMessage({type: "error", message: error.message}); }
  } else if (data.type === "request") {
    const reply = await handle(data.url);
    const transfer = reply.body instanceof ArrayBuffer ? [reply.body] : [];
    postMessage({type: "response", id: data.id, ...reply}, transfer);
  }
};
