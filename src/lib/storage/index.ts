export * from './types';
export { DEFAULT_MAIN_TYP } from './indexedDbRepo';
import { indexedDbRepo } from './indexedDbRepo';

// 将来ログイン状態に応じてクラウド保存実装へ切り替える窓口
export const projectRepo = indexedDbRepo;