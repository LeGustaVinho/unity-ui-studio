using UnityEngine;

namespace UnityUIStudio.Runtime
{
    public interface IUIStudioNavigator
    {
        void ExecuteTransition(UIStudioTransitionAction action, string targetScreenId);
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

        public void Trigger()
        {
            var nav = GetComponentInParent<IUIStudioNavigator>() ?? GlobalNavigator;
            if (nav != null)
            {
                nav.ExecuteTransition(action, targetScreenId);
            }
            else
            {
                Debug.Log($"[UnityUIStudio] Trigger '{transitionId}': {action} -> {targetScreenId}", this);
            }
        }
    }
}
