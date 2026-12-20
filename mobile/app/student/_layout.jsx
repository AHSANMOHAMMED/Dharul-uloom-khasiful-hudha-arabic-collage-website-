import RoleTabs from '../../components/RoleTabs';
import { useAuth } from '../../lib/auth';

export default function StudentLayout() {
  const { isFeatureEnabled } = useAuth();
  return (
    <RoleTabs
      portal="/student"
      tabs={[
        { name: 'index', title: 'tabs.home', icon: 'home-outline' },
        { name: 'fees', title: 'tabs.fees', icon: 'wallet-outline', hidden: !isFeatureEnabled('erp_fees') },
        { name: 'results', title: 'tabs.results', icon: 'ribbon-outline', hidden: !isFeatureEnabled('erp_academics') },
        { name: 'learn', title: 'tabs.learn', icon: 'book-outline', hidden: !isFeatureEnabled('erp_academics') },
        { name: 'more', title: 'tabs.more', icon: 'menu-outline' },
      ]}
    />
  );
}
