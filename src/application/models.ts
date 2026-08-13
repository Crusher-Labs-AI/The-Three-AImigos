export interface ModelsRefreshResult { refreshed: number }
export interface ModelsDependencies { refresh(options: { allowProbe: boolean }): Promise<ModelsRefreshResult> }
export const refreshModels = (options: { allowProbe: boolean }, dependencies: ModelsDependencies): Promise<ModelsRefreshResult> => dependencies.refresh({ allowProbe: options.allowProbe });
