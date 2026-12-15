import {
  getCompatibleParams,
  type ParamConfig,
} from '../../constants/model-config';
import {
  getBananaExtraControls,
  NANO_BANANA_3_MODEL_ID,
} from '../../constants/nano-banana';
import { resolveInvocationPlanFromRoute } from '../../services/provider-routing';
import { getBananaProvider } from '../../services/provider-routing/nano-banana-provider';
import type { ModelRef } from '../../utils/settings-manager';

export function getBananaControls(modelRef: ModelRef | null): ParamConfig[] {
  const plan = resolveInvocationPlanFromRoute(
    'image',
    modelRef || NANO_BANANA_3_MODEL_ID
  );
  const provider =
    plan?.binding.protocol === 'google.generateContent' &&
    getBananaProvider(plan.provider.baseUrl);
  const params = getCompatibleParams(NANO_BANANA_3_MODEL_ID);
  if (!provider || (modelRef?.profileId && modelRef.profileId !== plan?.provider.profileId)) return params;
  return [...params, ...getBananaExtraControls(provider)];
}
