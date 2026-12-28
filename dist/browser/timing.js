import { randomInt } from 'node:crypto';
export function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error('Aborted'));
            return;
        }
        const id = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(id);
            reject(new Error('Aborted'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
export function randomIntInclusive(min, max) {
    if (max < min) {
        const t = min;
        min = max;
        max = t;
    }
    return randomInt(min, max + 1);
}
export async function sleepRandom(minMs, maxMs, signal) {
    const ms = randomIntInclusive(minMs, maxMs);
    return sleep(ms, signal);
}
//# sourceMappingURL=timing.js.map