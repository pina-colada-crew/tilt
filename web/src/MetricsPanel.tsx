import React, { useEffect, useState, useCallback } from "react"
import styled from "styled-components"
import { AnimDuration, Color, Font, FontSize, SizeUnit } from "./style-helpers"

// Types for metrics data
interface NodeMetrics {
  name: string
  cpuCores: string
  cpuPercent: number
  memBytes: string
  memPercent: number
  cpuCapacity: string
  memCapacity: string
}

interface PodMetrics {
  namespace: string
  name: string
  cpuCores: string
  memBytes: string
  cpuNano: number
  memBytesN: number
  cpuRequest?: string
  memRequest?: string
  cpuLimit?: string
  memLimit?: string
}

interface ClusterMetrics {
  node: NodeMetrics
  pods: PodMetrics[]
  error?: string
}

// Styled components
const MetricsPanelRoot = styled.div`
  position: relative;
  display: flex;
  align-items: center;
  margin-right: ${SizeUnit(0.5)};
`

const CompactMetricsButton = styled.button`
  display: flex;
  align-items: center;
  gap: ${SizeUnit(0.25)};
  background: transparent;
  border: 1px solid ${Color.gray40};
  border-radius: 4px;
  padding: ${SizeUnit(0.2)} ${SizeUnit(0.4)};
  cursor: pointer;
  transition: border-color ${AnimDuration.short} ease;

  &:hover {
    border-color: ${Color.gray60};
  }
`

const MetricBarContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 45px;
`

const MetricLabel = styled.span`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallester};
  color: ${Color.gray60};
  margin-bottom: 2px;
`

const MetricBarOuter = styled.div`
  width: 40px;
  height: 6px;
  background: ${Color.gray30};
  border-radius: 3px;
  overflow: hidden;
`

interface MetricBarInnerProps {
  $percent: number
}

function getColorForPercent(percent: number): string {
  if (percent >= 85) return Color.red
  if (percent >= 70) return Color.yellow
  return Color.green
}

const MetricBarInner = styled.div<MetricBarInnerProps>`
  height: 100%;
  width: ${(props) => Math.min(100, props.$percent)}%;
  background: ${(props) => getColorForPercent(props.$percent)};
  transition: width ${AnimDuration.default} ease, background ${AnimDuration.default} ease;
`

const PercentText = styled.span`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallester};
  color: ${Color.grayLightest};
  margin-top: 1px;
`

const Dropdown = styled.div`
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: ${SizeUnit(0.25)};
  background: ${Color.gray20};
  border: 1px solid ${Color.gray40};
  border-radius: 4px;
  padding: ${SizeUnit(0.5)};
  min-width: 300px;
  max-height: 400px;
  overflow-y: auto;
  z-index: 1000;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
`

const DropdownSection = styled.div`
  margin-bottom: ${SizeUnit(0.5)};

  &:last-child {
    margin-bottom: 0;
  }
`

const SectionTitle = styled.h4`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallest};
  color: ${Color.gray70};
  margin: 0 0 ${SizeUnit(0.25)} 0;
  padding-bottom: ${SizeUnit(0.15)};
  border-bottom: 1px solid ${Color.gray40};
`

const NodeMetricsDisplay = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: ${SizeUnit(0.25)};
`

const NodeMetricItem = styled.div`
  display: flex;
  flex-direction: column;
`

const NodeMetricLabel = styled.span`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallester};
  color: ${Color.gray60};
`

const NodeMetricValue = styled.span`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallest};
  color: ${Color.grayLightest};
`

const LargeMetricBar = styled.div`
  margin-top: ${SizeUnit(0.15)};
`

const LargeMetricBarOuter = styled.div`
  width: 100%;
  height: 8px;
  background: ${Color.gray30};
  border-radius: 4px;
  overflow: hidden;
`

const PodList = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${SizeUnit(0.15)};
  max-height: 250px;
  overflow-y: auto;
`

const PodItem = styled.div`
  padding: ${SizeUnit(0.25)};
  background: ${Color.gray30};
  border-radius: 3px;
`

const PodName = styled.div`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallest};
  color: ${Color.grayLightest};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-bottom: ${SizeUnit(0.15)};
`

const PodMetricsGrid = styled.div`
  display: grid;
  grid-template-columns: auto 1fr 1fr 1fr;
  gap: ${SizeUnit(0.1)} ${SizeUnit(0.25)};
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallest};
`

const PodMetricHeader = styled.span`
  color: ${Color.gray50};
  text-align: right;
`

const PodMetricLabel = styled.span`
  color: ${Color.gray60};
`

const PodMetricValue = styled.span`
  color: ${Color.grayLightest};
  text-align: right;
`

const PodMetricSecondary = styled.span`
  color: ${Color.gray50};
  text-align: right;
`

const ErrorMessage = styled.div`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallest};
  color: ${Color.yellow};
  padding: ${SizeUnit(0.25)};
`

const LoadingText = styled.span`
  font-family: ${Font.monospace};
  font-size: ${FontSize.smallester};
  color: ${Color.gray60};
`

// Helper to format bytes
function formatBytes(bytesStr: string): string {
  // Parse kubernetes quantity format (e.g., "123456Ki", "1Gi", "500Mi")
  const match = bytesStr.match(/^(\d+(?:\.\d+)?)\s*([KMGTPE]i?)?$/i)
  if (!match) return bytesStr

  let value = parseFloat(match[1])
  const unit = match[2]?.toLowerCase() || ""

  // Convert to bytes first
  const multipliers: Record<string, number> = {
    "": 1,
    k: 1000,
    ki: 1024,
    m: 1000000,
    mi: 1048576,
    g: 1000000000,
    gi: 1073741824,
  }

  const multiplier = multipliers[unit] || 1
  const bytes = value * multiplier

  // Format to human readable
  if (bytes >= 1073741824) {
    return `${(bytes / 1073741824).toFixed(1)}Gi`
  } else if (bytes >= 1048576) {
    return `${(bytes / 1048576).toFixed(0)}Mi`
  } else if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(0)}Ki`
  }
  return `${bytes}B`
}

// Component for individual metric bar
interface MetricBarProps {
  label: string
  percent: number
}

function MetricBar({ label, percent }: MetricBarProps) {
  return (
    <MetricBarContainer>
      <MetricLabel>{label}</MetricLabel>
      <MetricBarOuter>
        <MetricBarInner $percent={percent} />
      </MetricBarOuter>
      <PercentText>{percent.toFixed(0)}%</PercentText>
    </MetricBarContainer>
  )
}

// Main component
export function MetricsPanel() {
  const [metrics, setMetrics] = useState<ClusterMetrics | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchMetrics = useCallback(async () => {
    try {
      const response = await fetch("/api/metrics/cluster")
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const data: ClusterMetrics = await response.json()
      if (data.error) {
        setError(data.error)
        setMetrics(null)
      } else {
        setMetrics(data)
        setError(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch metrics")
      setMetrics(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchMetrics()
    const interval = setInterval(fetchMetrics, 15000)
    return () => clearInterval(interval)
  }, [fetchMetrics])

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!expanded) return

    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Element
      if (!target.closest("[data-metrics-panel]")) {
        setExpanded(false)
      }
    }

    document.addEventListener("click", handleClickOutside)
    return () => document.removeEventListener("click", handleClickOutside)
  }, [expanded])

  if (loading) {
    return (
      <MetricsPanelRoot>
        <LoadingText>Loading metrics...</LoadingText>
      </MetricsPanelRoot>
    )
  }

  if (error || !metrics) {
    return (
      <MetricsPanelRoot data-metrics-panel>
        <CompactMetricsButton
          onClick={() => setExpanded(!expanded)}
          title={error || "Metrics unavailable"}
        >
          <MetricBar label="CPU" percent={0} />
          <MetricBar label="Mem" percent={0} />
        </CompactMetricsButton>
        {expanded && (
          <Dropdown>
            <ErrorMessage>{error || "Metrics unavailable"}</ErrorMessage>
          </Dropdown>
        )}
      </MetricsPanelRoot>
    )
  }

  // Sort pods by memory usage (descending)
  const sortedPods = [...metrics.pods].sort((a, b) => {
    return b.memBytesN - a.memBytesN
  })

  return (
    <MetricsPanelRoot data-metrics-panel>
      <CompactMetricsButton
        onClick={() => setExpanded(!expanded)}
        title="Click to view detailed metrics"
      >
        <MetricBar label="CPU" percent={metrics.node.cpuPercent} />
        <MetricBar label="Mem" percent={metrics.node.memPercent} />
      </CompactMetricsButton>

      {expanded && (
        <Dropdown>
          <DropdownSection>
            <SectionTitle>Node: {metrics.node.name}</SectionTitle>
            <NodeMetricsDisplay>
              <NodeMetricItem>
                <NodeMetricLabel>CPU</NodeMetricLabel>
                <NodeMetricValue>
                  {metrics.node.cpuCores} / {metrics.node.cpuCapacity} ({metrics.node.cpuPercent.toFixed(0)}%)
                </NodeMetricValue>
                <LargeMetricBar>
                  <LargeMetricBarOuter>
                    <MetricBarInner $percent={metrics.node.cpuPercent} />
                  </LargeMetricBarOuter>
                </LargeMetricBar>
              </NodeMetricItem>
              <NodeMetricItem>
                <NodeMetricLabel>Memory</NodeMetricLabel>
                <NodeMetricValue>
                  {formatBytes(metrics.node.memBytes)} / {formatBytes(metrics.node.memCapacity)} ({metrics.node.memPercent.toFixed(0)}%)
                </NodeMetricValue>
                <LargeMetricBar>
                  <LargeMetricBarOuter>
                    <MetricBarInner $percent={metrics.node.memPercent} />
                  </LargeMetricBarOuter>
                </LargeMetricBar>
              </NodeMetricItem>
            </NodeMetricsDisplay>
          </DropdownSection>

          <DropdownSection>
            <SectionTitle>Pods ({sortedPods.length})</SectionTitle>
            <PodList>
              {sortedPods.map((pod) => (
                <PodItem key={`${pod.namespace}/${pod.name}`}>
                  <PodName title={`${pod.namespace}/${pod.name}`}>
                    {pod.name}
                  </PodName>
                  <PodMetricsGrid>
                    <PodMetricHeader></PodMetricHeader>
                    <PodMetricHeader>Usage</PodMetricHeader>
                    <PodMetricHeader>Request</PodMetricHeader>
                    <PodMetricHeader>Limit</PodMetricHeader>

                    <PodMetricLabel>CPU</PodMetricLabel>
                    <PodMetricValue>{pod.cpuCores}</PodMetricValue>
                    <PodMetricSecondary>{pod.cpuRequest || "-"}</PodMetricSecondary>
                    <PodMetricSecondary>{pod.cpuLimit || "-"}</PodMetricSecondary>

                    <PodMetricLabel>Mem</PodMetricLabel>
                    <PodMetricValue>{formatBytes(pod.memBytes)}</PodMetricValue>
                    <PodMetricSecondary>{pod.memRequest ? formatBytes(pod.memRequest) : "-"}</PodMetricSecondary>
                    <PodMetricSecondary>{pod.memLimit ? formatBytes(pod.memLimit) : "-"}</PodMetricSecondary>
                  </PodMetricsGrid>
                </PodItem>
              ))}
            </PodList>
          </DropdownSection>
        </Dropdown>
      )}
    </MetricsPanelRoot>
  )
}
