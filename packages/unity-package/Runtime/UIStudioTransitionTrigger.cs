using UnityEngine;

namespace UnityUIStudio.Runtime
{
    public interface IUIStudioNavigator
    {
        void ExecuteTransition(UIStudioTransitionAction action, string targetScreenId);
    }

    public interface IUIStudioVariantNavigator : IUIStudioNavigator
    {
        void ExecuteTransition(UIStudioTransitionAction action, string targetScreenId, string targetAlternativeId);
    }

    public interface IUIStudioStateAwareNavigator : IUIStudioVariantNavigator
    {
        bool TryExecuteTriggerOverride(UIStudioTransitionTrigger trigger);
    }

    /// <summary>
    /// Agnostic transition component persistently wired to Button.onClick by Unity UI Studio Importer.
    /// Delegates navigation to the nearest IUIStudioNavigator in the hierarchy (or global handler).
    /// </summary>
    [AddComponentMenu("Unity UI Studio/Transition Trigger")]
    public class UIStudioTransitionTrigger : MonoBehaviour
    {
        public static IUIStudioNavigator GlobalNavigator;

        public string transitionId;
        public UIStudioTransitionAction action;
        public string targetScreenId;
        public string targetAlternativeId;

        public void Trigger()
        {
            var nav = GetComponentInParent<IUIStudioNavigator>() ?? GlobalNavigator;
            if (nav is IUIStudioStateAwareNavigator stateNav && stateNav.TryExecuteTriggerOverride(this))
            {
                return;
            }
            if (nav is IUIStudioVariantNavigator variantNav)
            {
                variantNav.ExecuteTransition(action, targetScreenId, targetAlternativeId);
            }
            else if (nav != null)
            {
                nav.ExecuteTransition(action, targetScreenId);
            }
            else
            {
                var targetDesc = string.IsNullOrEmpty(targetAlternativeId)
                    ? targetScreenId
                    : $"{targetScreenId}@{targetAlternativeId}";
                Debug.Log($"[UnityUIStudio] Trigger '{transitionId}': {action} -> {targetDesc}", this);
            }
        }
    }
}
