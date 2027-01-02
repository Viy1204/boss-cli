import type { CommandExecutionResult } from '../common/errors.js';
import { type RecommendCandidate } from './recommend.js';
export type FavoriteCommand = {
    kind: 'set';
    candidateTarget: string;
    candidateIndex?: number;
    desired: 'saved' | 'unsaved';
} | {
    kind: 'list';
};
export type FavoriteData = {
    mode: 'list';
    finished: boolean;
    count: number;
    candidates: RecommendCandidate[];
} | {
    mode: 'set';
    source: 'search' | 'recommend' | 'favorites';
    candidate: {
        name: string;
        index: number;
    };
    desired: 'saved' | 'unsaved';
    status: 'saved' | 'unsaved';
    changed: boolean;
    snapshotInvalidated: boolean;
    message: string;
};
export declare function runFavoriteResult(command: FavoriteCommand): Promise<CommandExecutionResult<FavoriteData>>;
export declare function runFavorite(command: FavoriteCommand): Promise<string>;
//# sourceMappingURL=favorite.d.ts.map