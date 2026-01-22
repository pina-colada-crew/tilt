package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/resource"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/tools/clientcmd"
	metricsv "k8s.io/metrics/pkg/client/clientset/versioned"

	"github.com/tilt-dev/tilt/pkg/apis/core/v1alpha1"
)

// ClusterMetricsResponse represents the metrics data returned to the frontend
type ClusterMetricsResponse struct {
	Node  NodeMetrics  `json:"node"`
	Pods  []PodMetrics `json:"pods"`
	Error string       `json:"error,omitempty"`
}

// NodeMetrics represents CPU and memory usage for a node
type NodeMetrics struct {
	Name       string  `json:"name"`
	CPUCores   string  `json:"cpuCores"`   // formatted as decimal cores, e.g., "0.456"
	CPUPercent float64 `json:"cpuPercent"` // percent of node capacity
	MemBytes   string  `json:"memBytes"`
	MemPercent float64 `json:"memPercent"`

	// Capacity fields for "usage / capacity" display
	CPUCapacity string `json:"cpuCapacity"` // e.g., "4" for 4 cores
	MemCapacity string `json:"memCapacity"` // e.g., "8Gi"
}

// PodMetrics represents CPU and memory usage for a pod
type PodMetrics struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`

	// Current usage (formatted)
	CPUCores string `json:"cpuCores"` // e.g., "0.07" (decimal cores) instead of "73565489n"
	MemBytes string `json:"memBytes"`

	// Numeric values for frontend sorting
	CPUNano   int64 `json:"cpuNano"`   // nanocores for sorting
	MemBytesN int64 `json:"memBytesN"` // bytes for sorting

	// Resource requests (minimum guaranteed)
	CPURequest string `json:"cpuRequest,omitempty"`
	MemRequest string `json:"memRequest,omitempty"`

	// Resource limits (maximum allowed)
	CPULimit string `json:"cpuLimit,omitempty"`
	MemLimit string `json:"memLimit,omitempty"`
}

// GetClusterMetrics handles the /api/metrics/cluster endpoint
func (s *HeadsUpServer) GetClusterMetrics(w http.ResponseWriter, req *http.Request) {
	ctx := req.Context()

	// Get cluster configuration from store
	state := s.store.RLockState()
	clusters := state.Clusters
	s.store.RUnlockState()

	// Find the default Kubernetes cluster
	var k8sCluster *v1alpha1.Cluster
	for _, cluster := range clusters {
		if cluster.Spec.Connection != nil && cluster.Spec.Connection.Kubernetes != nil {
			k8sCluster = cluster
			break
		}
	}

	if k8sCluster == nil {
		writeMetricsError(w, "No Kubernetes cluster found")
		return
	}

	// Get the kubeconfig path from the cluster status
	if k8sCluster.Status.Connection == nil ||
		k8sCluster.Status.Connection.Kubernetes == nil ||
		k8sCluster.Status.Connection.Kubernetes.ConfigPath == "" {
		writeMetricsError(w, "Cluster not connected")
		return
	}

	configPath := k8sCluster.Status.Connection.Kubernetes.ConfigPath

	// Create Kubernetes clients using the kubeconfig
	response, err := fetchClusterMetrics(ctx, configPath)
	if err != nil {
		writeMetricsError(w, err.Error())
		return
	}

	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(response); err != nil {
		http.Error(w, fmt.Sprintf("Error encoding response: %v", err), http.StatusInternalServerError)
	}
}

func writeMetricsError(w http.ResponseWriter, errMsg string) {
	w.Header().Set("Content-Type", "application/json")
	response := ClusterMetricsResponse{
		Error: errMsg,
	}
	json.NewEncoder(w).Encode(response)
}

func fetchClusterMetrics(ctx context.Context, kubeconfigPath string) (*ClusterMetricsResponse, error) {
	// Build config from kubeconfig file
	config, err := clientcmd.BuildConfigFromFlags("", kubeconfigPath)
	if err != nil {
		return nil, fmt.Errorf("failed to build config: %w", err)
	}

	// Create standard Kubernetes clientset for node capacity
	clientset, err := kubernetes.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create clientset: %w", err)
	}

	// Create metrics clientset
	metricsClient, err := metricsv.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create metrics client: %w", err)
	}

	response := &ClusterMetricsResponse{}

	// Fetch node metrics
	nodeMetrics, err := fetchNodeMetrics(ctx, clientset, metricsClient)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch node metrics: %w", err)
	}
	response.Node = nodeMetrics

	// Fetch pod metrics
	podMetrics, err := fetchPodMetrics(ctx, clientset, metricsClient)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch pod metrics: %w", err)
	}
	response.Pods = podMetrics

	return response, nil
}

func fetchNodeMetrics(ctx context.Context, clientset *kubernetes.Clientset, metricsClient *metricsv.Clientset) (NodeMetrics, error) {
	// Get nodes for capacity information
	nodes, err := clientset.CoreV1().Nodes().List(ctx, metav1.ListOptions{})
	if err != nil {
		return NodeMetrics{}, fmt.Errorf("failed to list nodes: %w", err)
	}

	if len(nodes.Items) == 0 {
		return NodeMetrics{}, fmt.Errorf("no nodes found")
	}

	// For minikube, we typically have a single node
	node := nodes.Items[0]
	cpuCapacity := node.Status.Capacity.Cpu()
	memCapacity := node.Status.Capacity.Memory()

	// Get node metrics
	nodeMetricsList, err := metricsClient.MetricsV1beta1().NodeMetricses().List(ctx, metav1.ListOptions{})
	if err != nil {
		return NodeMetrics{}, fmt.Errorf("failed to fetch node metrics (is metrics-server installed?): %w", err)
	}

	if len(nodeMetricsList.Items) == 0 {
		return NodeMetrics{}, fmt.Errorf("no node metrics available")
	}

	nodeMetric := nodeMetricsList.Items[0]
	cpuUsage := nodeMetric.Usage.Cpu()
	memUsage := nodeMetric.Usage.Memory()

	cpuPercent := calculatePercentage(cpuUsage, cpuCapacity)
	memPercent := calculatePercentage(memUsage, memCapacity)

	return NodeMetrics{
		Name:        node.Name,
		CPUCores:    formatCPU(cpuUsage),
		CPUPercent:  cpuPercent,
		MemBytes:    memUsage.String(),
		MemPercent:  memPercent,
		CPUCapacity: formatCPU(cpuCapacity),
		MemCapacity: memCapacity.String(),
	}, nil
}

func fetchPodMetrics(ctx context.Context, clientset *kubernetes.Clientset, metricsClient *metricsv.Clientset) ([]PodMetrics, error) {
	// Fetch pod specs for requests/limits
	podList, err := clientset.CoreV1().Pods("").List(ctx, metav1.ListOptions{})
	if err != nil {
		return nil, fmt.Errorf("failed to list pods: %w", err)
	}

	// Create lookup map by namespace/name
	podSpecMap := make(map[string]corev1.Pod)
	for _, pod := range podList.Items {
		key := pod.Namespace + "/" + pod.Name
		podSpecMap[key] = pod
	}

	// Fetch pod metrics
	podMetricsList, err := metricsClient.MetricsV1beta1().PodMetricses("").List(ctx, metav1.ListOptions{})
	if err != nil {
		return nil, fmt.Errorf("failed to fetch pod metrics: %w", err)
	}

	var podMetrics []PodMetrics
	for _, pm := range podMetricsList.Items {
		// Aggregate container metrics for each pod
		var totalCPU resource.Quantity
		var totalMem resource.Quantity

		for _, container := range pm.Containers {
			totalCPU.Add(*container.Usage.Cpu())
			totalMem.Add(*container.Usage.Memory())
		}

		metric := PodMetrics{
			Namespace: pm.Namespace,
			Name:      pm.Name,
			CPUCores:  formatCPU(&totalCPU),
			MemBytes:  totalMem.String(),
			CPUNano:   totalCPU.ScaledValue(resource.Nano),
			MemBytesN: totalMem.Value(),
		}

		// Look up pod spec for requests/limits
		key := pm.Namespace + "/" + pm.Name
		if podSpec, ok := podSpecMap[key]; ok {
			cpuReq, memReq, cpuLim, memLim := aggregateResources(podSpec.Spec.Containers)

			if !cpuReq.IsZero() {
				metric.CPURequest = formatCPU(&cpuReq)
			}
			if !memReq.IsZero() {
				metric.MemRequest = memReq.String()
			}
			if !cpuLim.IsZero() {
				metric.CPULimit = formatCPU(&cpuLim)
			}
			if !memLim.IsZero() {
				metric.MemLimit = memLim.String()
			}
		}

		podMetrics = append(podMetrics, metric)
	}

	return podMetrics, nil
}

func calculatePercentage(usage, capacity *resource.Quantity) float64 {
	if capacity.IsZero() {
		return 0
	}

	usageValue := usage.AsApproximateFloat64()
	capacityValue := capacity.AsApproximateFloat64()

	if capacityValue == 0 {
		return 0
	}

	return (usageValue / capacityValue) * 100
}

// formatCPU converts CPU quantity to decimal cores
// e.g., 73565489n -> "0.07", 1500m -> "1.5", 12000m -> "12"
func formatCPU(q *resource.Quantity) string {
	milliValue := q.MilliValue()
	cores := float64(milliValue) / 1000.0 // 1000m = 1 core
	if cores < 0.01 {
		return fmt.Sprintf("%.3f", cores) // "0.007"
	}
	if cores < 1 {
		return fmt.Sprintf("%.2f", cores) // "0.45"
	}
	if cores < 10 {
		return fmt.Sprintf("%.1f", cores) // "4.5"
	}
	return fmt.Sprintf("%.0f", cores) // "12"
}

// aggregateResources sums up CPU and memory requests/limits from all containers
func aggregateResources(containers []corev1.Container) (cpuReq, memReq, cpuLim, memLim resource.Quantity) {
	for _, c := range containers {
		if req, ok := c.Resources.Requests[corev1.ResourceCPU]; ok {
			cpuReq.Add(req)
		}
		if req, ok := c.Resources.Requests[corev1.ResourceMemory]; ok {
			memReq.Add(req)
		}
		if lim, ok := c.Resources.Limits[corev1.ResourceCPU]; ok {
			cpuLim.Add(lim)
		}
		if lim, ok := c.Resources.Limits[corev1.ResourceMemory]; ok {
			memLim.Add(lim)
		}
	}
	return
}
