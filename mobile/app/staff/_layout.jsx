import RoleTabs from '../../components/RoleTabs';
import { useAuth } from '../../lib/auth';
import { staffTabsFor } from '../../lib/rolePortals';

export default function StaffLayout() {
  const { profile, dutyCodes, isFeatureEnabled } = useAuth();
  const { tabs } = staffTabsFor(profile, dutyCodes, isFeatureEnabled);
  return <RoleTabs portal="/staff" tabs={tabs} />;
}
