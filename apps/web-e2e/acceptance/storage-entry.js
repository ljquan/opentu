// Test-only entry: compiled separately, never included in the shipped application.
import { assetStorageService } from '@acceptance/services/asset-storage-service';
import { unifiedCacheService } from '@acceptance/services/unified-cache-service';
import {
  modelPricingService,
  formatModelPrice,
} from '@acceptance/utils/model-pricing-service';
import {
  settingsManager,
  providerPricingCacheSettings,
} from '@acceptance/utils/settings-manager';

window.acceptance = {
  assets: assetStorageService,
  cache: unifiedCacheService,
  pricing: modelPricingService,
  settings: settingsManager,
  pricingSettings: providerPricingCacheSettings,
  formatModelPrice,
};
await settingsManager.waitForInitialization();
document.body.dataset.ready = 'true';
