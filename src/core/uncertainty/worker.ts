import type { UncertaintyWorkerRequest } from "./types";
import { createWorkerMessageHandler } from "./workerProtocol";

const workerScope = self as unknown as {
  postMessage: (msg: unknown) => void;
  addEventListener: (
    type: "message",
    listener: (ev: MessageEvent<UncertaintyWorkerRequest>) => void,
  ) => void;
};

const handleMessage = createWorkerMessageHandler((msg) => {
  workerScope.postMessage(msg);
});

workerScope.addEventListener("message", (event) => {
  handleMessage(event.data);
});
