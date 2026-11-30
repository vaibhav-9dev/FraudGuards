import React from 'react';
import { MlAnalyticsPage } from './MlAnalyticsPage';
import { StorageService } from '../services/storage';

export const ModelPerformancePage: React.FC = () => {
  const storage = StorageService.getInstance();
  const evaluation = storage.getModelEvaluation();
  const { status } = storage.getBackendStatus();

  return (
    <MlAnalyticsPage
      evaluation={evaluation}
      backendStatus={status}
      onRefresh={() => {
        storage.syncFromBackend().catch(() => {});
      }}
    />
  );
};
