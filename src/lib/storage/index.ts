export * from './types';
export { DEFAULT_MAIN_TYP, defaultLibraryDir, fsRepo, getLibraryDir, loadBinaries, readBinary, setLibraryDir, withContent } from './fsRepo';
import { fsRepo } from './fsRepo';

export const projectRepo = fsRepo;
