import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  CreateGameRequest,
  ListGamesQuery,
  ListGamesResponse,
  SavedGameDetail,
} from '../types/index.js';

export interface GameRepository {
  init(): Promise<void>;
  list(query?: ListGamesQuery): Promise<ListGamesResponse>;
  getById(id: string): Promise<SavedGameDetail | null>;
  create(input: CreateGameRequest): Promise<SavedGameDetail>;
  delete(id: string): Promise<boolean>;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_GAMES_FILE = path.resolve(currentDir, '../../data/games.json');

/**
 * JSON-file implementation of GameRepository (MS5 will complete full CRUD).
 * Ensures the data directory and games.json file exist on instantiation.
 */
export class JsonGameRepository implements GameRepository {
  private readonly filePath: string;

  constructor(filePath: string = DEFAULT_GAMES_FILE) {
    this.filePath = filePath;
    this.ensureStorageReady();
  }

  public getFilePath(): string {
    return this.filePath;
  }

  private ensureStorageReady(): void {
    const dir = path.dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    if (!existsSync(this.filePath)) {
      writeFileSync(this.filePath, '[]\n', 'utf-8');
    }
  }

  public async init(): Promise<void> {
    this.ensureStorageReady();
  }

  public async list(_query?: ListGamesQuery): Promise<ListGamesResponse> {
    // Full filtering and pagination implemented in MS5
    return { games: [], total: 0 };
  }

  public async getById(_id: string): Promise<SavedGameDetail | null> {
    // Full lookup implemented in MS5
    return null;
  }

  public async create(_input: CreateGameRequest): Promise<SavedGameDetail> {
    throw new Error('JsonGameRepository.create is not implemented yet (MS5).');
  }

  public async delete(_id: string): Promise<boolean> {
    throw new Error('JsonGameRepository.delete is not implemented yet (MS5).');
  }
}
