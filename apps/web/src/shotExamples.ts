/** User-provided illustrative angle examples. Never use these as submitted inspection evidence. */
export const SHOT_EXAMPLES: Record<string, string> = {
  FRONT: "/images/shot-guides/front.webp",
  FRONT_LEFT_45: "/images/shot-guides/front_left_45.webp",
  LEFT_SIDE: "/images/shot-guides/left_side.webp",
  REAR_LEFT_45: "/images/shot-guides/rear_left_45.webp",
  REAR: "/images/shot-guides/rear.webp",
  REAR_RIGHT_45: "/images/shot-guides/rear_right_45.webp",
  RIGHT_SIDE: "/images/shot-guides/right_side.webp",
  FRONT_RIGHT_45: "/images/shot-guides/front_right_45.webp",
  ROOF_AND_GLASS: "/images/shot-guides/roof_and_glass.webp",
  CHASSIS_NUMBER: "/images/shot-guides/chassis_number.webp",
  ODOMETER: "/images/shot-guides/odometer.webp",
  ENGINE_BAY: "/images/shot-guides/engine_bay.webp",
};

export const SHOT_IMAGE_META: Record<string, { width: number; height: number; placeholder: string }> = {"CHASSIS_NUMBER":{"width":960,"height":540,"placeholder":"data:image/webp;base64,UklGRsQAAABXRUJQVlA4ILgAAAAQBQCdASogABIAPwFyrlCrJyQisBgIAWAgCWcAADAGC3S37t+z748iPqNw+gh6phGAAP7bn1tYRbT+zFOG6kGUmY4/cPK9cNDCoRNaOhHZguNORXUIBA0hxR1gmLLKcLs0UibSoD2WG/+OreLY8w4KKg85hnexaVIZ28imVXVYt0bsIqEXLMlXFgOpTwS86lOi7ZlmbhNGmI/4keTUZa7YK1qBOtTM/+91c9vrjYlnogTduXLAAAAA"},"ENGINE_BAY":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRuAAAABXRUJQVlA4INQAAABQBQCdASogABgAPwFqrU8rJiQiMAgBYCAJZQDKABuMme8Xuerkqyujkev2hWagP0QUdIAA+N3cZk89Y661gumwsfaFyiPAQ5eInNSbdXDPQimx2OjRK/8NUvLjrcE6k6ySW6e0rVS2BGAcYq0c6d4TTaxz6XfeUEMR0E2j/N6Daa0OluJSRp8XtWfRvo6MD5CJfP1GaIMK/Hn74f1yU7o6dkxOcwphZmdH4f7/04YYS7hII0gKjD0Qu4CpOx4LFKc3lvVRGrL87PwoKr7q6iG6kagAAA=="},"FRONT":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRsIAAABXRUJQVlA4ILYAAABwBQCdASogABgAPwFsrU8rJiQiMAgBYCAJYwDLpCHPwpn3Zmzlul/CMHVgdOmLic1gOGIAAP6RaxuLwrd6B0UIkmrhqAQ/1f94N6GmopmqexYh+oRHRmcS3f0A83UqCTF+0fsxS1RAIsniLje7l6na2wChkDk4QGpJ75Iih2A0AtK8u6vIi2mhtl/oX3W2W6hG30ns5sdZksnlOLU5XbSfAqvvrlNWHOt9eVatjUslSdDCmKAAAA=="},"FRONT_LEFT_45":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRtwAAABXRUJQVlA4INAAAABQBQCdASogABgAPwFwr1CrJqQisBgIAWAgCUAX/eXBUaMrJSQmv8t+/04O6gGH7C+FVAAA/tUQes0xYKDLCXYgV54/Mn+eNUXK/aB4eq0Qrq+MwT4PZ1Lw1L3+lLRqcd11mNa5DYgpz1blEzBcBfffZLl9QxfAYtIVmnKZWffJaZsXbzMmTTgTWUaFmNvnZLHobKqukZZ8fKlxaR3sAcF0mcogjwBIYATZOc+T7xkgXIlvYYQujPS3zqNZoxfPpvJrowY7TFGR40pOL/uqgZAA"},"FRONT_RIGHT_45":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRtAAAABXRUJQVlA4IMQAAABQBQCdASogABgAPwFqq08rJiOiMAgBYCAJZQAOfINgf8aNbkrBJMpiY00cs323U8abVAAA/PK/4I/nFf0UKb8TZOrtdSyoJIWcWdctJCONBlfFSRYTgGDsSKrQcpD54JM2AXOBT7IVheRGep8fJNJUYswysSCoqG9YSg8VJPkubzRMyC7cu32pqEiLpv/eStn9czwfZ4kudsK1AAKpu9UP9K7s09G0HhhtqSexlctDm9nxVqF7PiEj2N0JJeEpTIjDgAAA"},"LEFT_SIDE":{"width":960,"height":480,"placeholder":"data:image/webp;base64,UklGRrwAAABXRUJQVlA4ILAAAAAwBACdASogABAAPwFqrU6rJiQiMAgBYCAJZQAD5n5l60HjGvlVbdGpRzQA/tUX4fVoAPurN2dOPTIV/BNP3KHxrQ1YiW23gwP1y3vvVLNWrFgXs8b5n+IP59/IbYaAj/C6t+SkzHdvNtJIj0RP1695QRPEupsg86dixLpy59QmSBHWK/pNLLAKiWFLwnnIXrKuXfvHYTEshoE0ketP0Df2S8rhyY3jjxlZAPok6wAAAA=="},"ODOMETER":{"width":960,"height":540,"placeholder":"data:image/webp;base64,UklGRqgAAABXRUJQVlA4IJwAAAAwBQCdASogABIAPwForE6rJiQiMAgBYCAJZQDImCIZssBs5b3ApbkSGwtE0wlCYN11AAD+wRbhvdettQ6mtcB4VDNuGnhW/bTz6yeEnP1UPOvZYr0EVC5F+f2Fp3vEk4XcwgmsMR0PrU5ulojVkMZG1sOTbkGlmD2pBG/xIUJzu3QHRRcHrMo6Wc1zQGRlx5D/T88AWhMTyfWIAAA="},"REAR":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRsgAAABXRUJQVlA4ILwAAAAwBQCdASogABgAPwFqrE8rJiQiMAgBYCAJYwDG9CHNwG+eMWIbW2CbBFAgst6z/CXNAAD+xeGLUmEE1GjdMunKg8I495EVzzATwJdQGcFeH463/xMLLykcZEOIUz79/Q/PMmIMbhC4UvNKaRDQE+qeitU98sMVUa3T9+RJ/nym+dMU0tmfV+WrJf3ecf8brsONa+44m8KGvOEfyenszEOZTOsnFTbo0QONUjOf/XztBIp6XQJ9FwleHuu8AA=="},"REAR_LEFT_45":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRtoAAABXRUJQVlA4IM4AAABwBQCdASogABgAPwFqrE8rJiQiMAgBYCAJZwDLpzCJsou3JRJTiZmnj/SZflRxImA5ZOwAAP7F/Ts4G+zMKbwJkl2VmyAERKQ2NKrKvDEDh23MnXjNRepybMszqnN0FTHVv77ou4fL0av5EsHS7oz2e0H0SzW2Dj20q6TH+LkKFuwK+/L4cY+Rgq4dZ37wvAaDe3lMY4E399I3IJQgCzf5VKu6c3rCqVxT1D8bNEuSw5Swp6o4jxbMW6g72xkcDJRISdwuOCldlnpM8LwAAA=="},"REAR_RIGHT_45":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRtIAAABXRUJQVlA4IMYAAACQBQCdASogABgAPwFsr1ErJaQisBgIAWAgCWUAAI9cmawMJs8JBE0rOLY6yKwUjI/9uql9QAD+4AnxroRyj3cPsMuorXzvi2tOJKoswweMpKcidsA/nloVRwWLVNabtBjih4RKIrPjBMwMVUuIUdX8v9i65+1wJu35q/w50UirlKlMzD6u/IzXfHLL6g8jddx4WVW2+ekFctrpJw/r4hMMHzD58L+jmvw+7E6eGQvA5FBGhDcG61C524MqNs8xHDuDRSZmQAA="},"RIGHT_SIDE":{"width":960,"height":540,"placeholder":"data:image/webp;base64,UklGRr4AAABXRUJQVlA4ILIAAADwBACdASogABIAPwF0rlArJyQisBgIAWAgCWcAAIqnUOqa5QaKndnpm0iDamNu1oAA/sYD7zg0w7kNkxfZXQAqgCd0Jr9k5/m0gcNNe7Spu1RISj54VL+JAX231bdaeK3+jrD3xC0rctWHivqu5qc1ZDcC/qBcsM+NI2SDvIuHb0znFfrj9CmBdwkONxGgHl/0duC/4aCY9ZMfDbdb9hNXfkjo/OugeO0LS8YquIQbo4AA"},"ROOF_AND_GLASS":{"width":960,"height":717,"placeholder":"data:image/webp;base64,UklGRs4AAABXRUJQVlA4IMIAAACwBQCdASogABgAPwF0sFKrJqSiqAqpYCAJQBjPhnMNOByhV2aRgU+WuCr/jrssNM6EMQoa5AAA+6SQea6wMcswAJF9ZVVAGl3ETBj2sO9pOavC3rhY9VYvMoe4jY1W97S+2izQeg4BdE6Cxq8Ow9dYIlc+1gC3I8secCqH1374OkgzPlis3mIwgFssR8N5zaiprLu0ddPR4dOznZv9uHZZw34zFH2rMrXu6Kq7Aht8yIbn8mU5hpJVcjR2B6oL7eYAAA=="}};

const decoded = new Set<string>();
const pending = new Map<string, Promise<void>>();
export const isShotExampleReady = (code: string) => decoded.has(SHOT_EXAMPLES[code]);
export function warmShotExample(code: string): Promise<void> {
  const src = SHOT_EXAMPLES[code]; if (!src || decoded.has(src)) return Promise.resolve();
  const existing = pending.get(src); if (existing) return existing;
  const work = new Promise<void>((resolve) => {
    const img = new Image(); img.decoding = "async";
    img.onload = async () => { try { await img.decode(); } catch { /* already usable after load */ } decoded.add(src); pending.delete(src); resolve(); };
    img.onerror = () => { pending.delete(src); resolve(); }; // a failed preload must not block capture guidance
    img.src = src;
  });
  pending.set(src, work); return work;
}
