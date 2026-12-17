// app/exportHelpers.ts
// Pure formatting, render-stamp construction, image file export, and browser JSON
// session file download/upload helpers used by App.

import { COLOR_MODELS, resolveWavelengthSampler } from '../components/color/index.js';
import { resolveMeasurement } from '../compiler/plan/measurement.js';
import type { RenderStrategy, SceneDescription } from '../compiler/types.js';
import { SessionError } from '../errors/RenderErrors.js';
import type { Captured, SaveRequest } from './capture.js';
import type { SessionData } from './types.js';
import { floatToRGBE, saveImageFile, type RenderStamp } from './utils/file-export.js';

export interface RenderStampInput {
    picture: string;
    resolution: [number, number];
    spp: number;
    scene: SceneDescription | null;
    strategy: RenderStrategy | null;
    parameters: Record<string, any>;
    resetSalt: number;
}

/** Build the reproducibility stamp embedded in every saved file of `picture`. */
export function buildRenderStamp(input: RenderStampInput): RenderStamp {
    const { picture, resolution, spp, scene, strategy, parameters, resetSalt } = input;
    return {
        picture,
        // Data scenes append the .inst provenance — the scene id alone does not
        // determine a data-built image (fable-instance-clouds §7).
        scene: scene == null ? 'unknown' : scene.provenance !== undefined ? `${scene.id} [${scene.provenance}]` : scene.id,
        strategy: strategy == null ? null : {
            ...strategy,
            estimator: {
                ...strategy.estimator,
                wavelengths: resolveWavelengthSampler(COLOR_MODELS[strategy.measurement.color ?? 'rgb'], strategy.estimator.wavelengths),
            },
        },
        measurement: scene != null && strategy != null ? resolveMeasurement(scene, strategy) : null,
        parameters,
        spp,
        resolution,
        resetSalt,
        git: typeof __GIT_HASH__ !== 'undefined' ? __GIT_HASH__ : 'unknown',
        date: new Date().toISOString(),
    };
}

export function generateSessionFilename(now = new Date()): string {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    return `session_${year}${month}${day}_${hours}${minutes}${seconds}.json`;
}

export function generateExportFilename(prefix: string, extension: string, spp: number, now = new Date()): string {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `${prefix}_${year}${month}${day}_${hours}${minutes}_${spp}spp.${extension}`;
}

export function downloadSessionJson(session: SessionData, filename: string): void {
    const json = JSON.stringify(session, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    console.log(`Session saved: ${filename}`);
}

export function promptSessionFileLoad(onLoad: (session: SessionData, filename: string) => void): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
            const text = await file.text();
            const session = JSON.parse(text);
            onLoad(session, file.name);
        } catch (error) {
            if (error instanceof SessionError) throw error;
            throw new SessionError('Failed to load session from file', { filename: file.name, error });
        }
    };
    input.click();
}

export interface CapturedExportItem {
    request: SaveRequest;
    image: Captured;
    stamp: RenderStamp;
    name: string;
}

export async function saveCapturedPictures(
    captured: readonly CapturedExportItem[],
    width: number,
    height: number,
): Promise<void> {
    const rowBytes = width * 4;
    for (const { request, image, stamp, name } of captured) {
        const pixels = image.format === 'hdr' ? floatToRGBE(image.pixels, width, height) : image.pixels;
        await saveImageFile(
            image.format, width, height,
            (y) => pixels.subarray((height - 1 - y) * rowBytes, (height - y) * rowBytes),
            name, stamp,
        );
        console.log(`Saved ${request.picture} (${request.format}): ${name}`);
    }
}
