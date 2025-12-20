import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { getContractReadOnly, getContractWithSigner } from "./components/useContract";
import "./App.css";
import { useAccount } from 'wagmi';
import { useFhevm, useEncrypt, useDecrypt } from '../fhevm-sdk/src';

interface SentinelData {
  id: string;
  name: string;
  riskScore: number;
  timestamp: number;
  creator: string;
  publicValue1: number;
  publicValue2: number;
  description: string;
  isVerified: boolean;
  decryptedValue?: number;
}

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const [loading, setLoading] = useState(true);
  const [sentinelData, setSentinelData] = useState<SentinelData[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingData, setCreatingData] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ 
    visible: false, 
    status: "pending", 
    message: "" 
  });
  const [newData, setNewData] = useState({ name: "", riskScore: "", description: "" });
  const [selectedData, setSelectedData] = useState<SentinelData | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterRisk, setFilterRisk] = useState("all");
  const [userHistory, setUserHistory] = useState<string[]>([]);
  const [showMap, setShowMap] = useState(false);
  const [globalStats, setGlobalStats] = useState({ total: 0, verified: 0, averageRisk: 0, recent: 0 });
  const [contractAddress, setContractAddress] = useState("");
  const { initialize, isInitialized } = useFhevm();
  const { encrypt } = useEncrypt();
  const { verifyDecryption } = useDecrypt();

  useEffect(() => {
    const initFhevm = async () => {
      if (isConnected && !isInitialized) {
        try {
          await initialize();
        } catch (error) {
          console.error('FHEVM init error:', error);
        }
      }
    };
    initFhevm();
  }, [isConnected, isInitialized, initialize]);

  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      try {
        const contract = await getContractReadOnly();
        if (contract) {
          setContractAddress(await contract.getAddress());
          await loadSentinelData(contract);
        }
      } catch (error) {
        console.error('Load error:', error);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, [isConnected]);

  const loadSentinelData = async (contract: any) => {
    setIsRefreshing(true);
    try {
      const businessIds = await contract.getAllBusinessIds();
      const dataList: SentinelData[] = [];
      for (const id of businessIds) {
        try {
          const data = await contract.getBusinessData(id);
          dataList.push({
            id,
            name: data.name,
            riskScore: Number(data.publicValue1) || 0,
            timestamp: Number(data.timestamp),
            creator: data.creator,
            publicValue1: Number(data.publicValue1) || 0,
            publicValue2: Number(data.publicValue2) || 0,
            description: data.description,
            isVerified: data.isVerified,
            decryptedValue: Number(data.decryptedValue) || 0
          });
        } catch (e) {
          console.error('Data load error:', e);
        }
      }
      setSentinelData(dataList);
      updateGlobalStats(dataList);
    } catch (e) {
      console.error('Contract load error:', e);
    } finally {
      setIsRefreshing(false);
    }
  };

  const updateGlobalStats = (data: SentinelData[]) => {
    const total = data.length;
    const verified = data.filter(d => d.isVerified).length;
    const averageRisk = data.length > 0 ? data.reduce((sum, d) => sum + d.riskScore, 0) / data.length : 0;
    const recent = data.filter(d => Date.now()/1000 - d.timestamp < 86400).length;
    setGlobalStats({ total, verified, averageRisk, recent });
  };

  const handleCreateClick = () => {
    if (!isConnected) {
      setTransactionStatus({ visible: true, status: "error", message: "Connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return;
    }
    setShowCreateModal(true);
  };

  const createData = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    setCreatingData(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Creating encrypted data..." });
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("No contract");
      const riskValue = parseInt(newData.riskScore) || 0;
      const businessId = `sentinel-${Date.now()}`;
      const encryptedResult = await encrypt(contractAddress, address, riskValue);
      const tx = await contract.createBusinessData(
        businessId,
        newData.name,
        encryptedResult.encryptedData,
        encryptedResult.proof,
        riskValue,
        0,
        newData.description
      );
      setTransactionStatus({ visible: true, status: "pending", message: "Waiting for confirmation..." });
      await tx.wait();
      setTransactionStatus({ visible: true, status: "success", message: "Data created!" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      addUserHistory(`Created: ${newData.name}`);
      await loadSentinelData(contract);
      setShowCreateModal(false);
      setNewData({ name: "", riskScore: "", description: "" });
    } catch (e: any) {
      const errorMessage = e.message?.includes("user rejected") ? "Transaction rejected" : "Creation failed";
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setCreatingData(false); 
    }
  };

  const handleDecryptClick = async (id: string) => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    setTransactionStatus({ visible: true, status: "pending", message: "Decrypting..." });
    try {
      const contractRead = await getContractReadOnly();
      const contractWrite = await getContractWithSigner();
      if (!contractRead || !contractWrite) return;
      const data = await contractRead.getBusinessData(id);
      if (data.isVerified) {
        setTransactionStatus({ visible: true, status: "success", message: "Already verified" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
        return;
      }
      const encryptedValueHandle = await contractRead.getEncryptedValue(id);
      const result = await verifyDecryption(
        [encryptedValueHandle],
        contractAddress,
        (abiEncodedClearValues: string, decryptionProof: string) => 
          contractWrite.verifyDecryption(id, abiEncodedClearValues, decryptionProof)
      );
      setTransactionStatus({ visible: true, status: "pending", message: "Verifying on-chain..." });
      await loadSentinelData(contractRead);
      setTransactionStatus({ visible: true, status: "success", message: "Decryption verified!" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      addUserHistory(`Decrypted: ${id}`);
    } catch (e: any) {
      if (e.message?.includes("already verified")) {
        setTransactionStatus({ visible: true, status: "success", message: "Already verified" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
        return;
      }
      setTransactionStatus({ visible: true, status: "error", message: "Decryption failed" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const handleCheckAvailable = async () => {
    try {
      const contract = await getContractReadOnly();
      if (contract) {
        const available = await contract.isAvailable();
        if (available) {
          setTransactionStatus({ visible: true, status: "success", message: "Contract is available" });
          setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
          addUserHistory("Checked availability");
        }
      }
    } catch (e) {
      console.error('Availability check error:', e);
    }
  };

  const addUserHistory = (action: string) => {
    setUserHistory(prev => [`${new Date().toLocaleTimeString()}: ${action}`, ...prev.slice(0, 9)]);
  };

  const filteredData = sentinelData.filter(item => {
    const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                         item.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesFilter = filterRisk === "all" || 
                         (filterRisk === "high" && item.riskScore > 7) ||
                         (filterRisk === "medium" && item.riskScore >= 4 && item.riskScore <= 7) ||
                         (filterRisk === "low" && item.riskScore < 4);
    return matchesSearch && matchesFilter;
  });

  const renderRiskChart = () => {
    const riskLevels = { low: 0, medium: 0, high: 0 };
    sentinelData.forEach(item => {
      if (item.riskScore < 4) riskLevels.low++;
      else if (item.riskScore <= 7) riskLevels.medium++;
      else riskLevels.high++;
    });
    const total = sentinelData.length || 1;
    return (
      <div className="risk-chart">
        <div className="chart-bar" style={{ height: `${(riskLevels.high/total)*100}%` }}>
          <span>High</span>
        </div>
        <div className="chart-bar" style={{ height: `${(riskLevels.medium/total)*100}%` }}>
          <span>Medium</span>
        </div>
        <div className="chart-bar" style={{ height: `${(riskLevels.low/total)*100}%` }}>
          <span>Low</span>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Loading Sentinel System...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <h1>Silent Compliance Sentinel</h1>
          <p>FHE-Powered Risk Monitoring</p>
        </div>
        <div className="header-actions">
          <button onClick={handleCheckAvailable} className="check-btn">Check Status</button>
          <button onClick={handleCreateClick} className="create-btn">+ New Record</button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>

      <div className="main-layout">
        <div className="left-panel">
          <div className="panel-section">
            <h3>Global Statistics</h3>
            <div className="stats-grid">
              <div className="stat-item">
                <div className="stat-value">{globalStats.total}</div>
                <div className="stat-label">Total Records</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{globalStats.verified}</div>
                <div className="stat-label">Verified</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{globalStats.averageRisk.toFixed(1)}</div>
                <div className="stat-label">Avg Risk</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{globalStats.recent}</div>
                <div className="stat-label">Recent 24h</div>
              </div>
            </div>
          </div>

          <div className="panel-section">
            <h3>Risk Distribution</h3>
            <div className="chart-container">
              {renderRiskChart()}
            </div>
          </div>

          <div className="panel-section">
            <h3>FHE Process</h3>
            <div className="fhe-flow">
              <div className="flow-step">
                <div className="step-icon">1</div>
                <div className="step-text">Encrypt Integer</div>
              </div>
              <div className="flow-arrow">→</div>
              <div className="flow-step">
                <div className="step-icon">2</div>
                <div className="step-text">Store On-chain</div>
              </div>
              <div className="flow-arrow">→</div>
              <div className="flow-step">
                <div className="step-icon">3</div>
                <div className="step-text">Decrypt & Verify</div>
              </div>
            </div>
          </div>
        </div>

        <div className="center-panel">
          <div className="panel-section">
            <div className="section-header">
              <h3>Compliance Records</h3>
              <div className="search-filter">
                <input 
                  type="text" 
                  placeholder="Search records..." 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="search-input"
                />
                <select value={filterRisk} onChange={(e) => setFilterRisk(e.target.value)} className="filter-select">
                  <option value="all">All Risks</option>
                  <option value="low">Low Risk</option>
                  <option value="medium">Medium Risk</option>
                  <option value="high">High Risk</option>
                </select>
                <button onClick={() => loadSentinelData} disabled={isRefreshing} className="refresh-btn">
                  {isRefreshing ? "Refreshing..." : "Refresh"}
                </button>
              </div>
            </div>
            
            <div className="records-list">
              {filteredData.length === 0 ? (
                <div className="empty-state">
                  <p>No records found</p>
                  <button onClick={handleCreateClick} className="create-btn">Create First Record</button>
                </div>
              ) : filteredData.map((item, index) => (
                <div 
                  key={index} 
                  className={`record-item ${selectedData?.id === item.id ? "selected" : ""}`}
                  onClick={() => setSelectedData(item)}
                >
                  <div className="record-header">
                    <span className="record-name">{item.name}</span>
                    <span className={`risk-badge risk-${item.riskScore > 7 ? "high" : item.riskScore > 4 ? "medium" : "low"}`}>
                      Risk: {item.riskScore}/10
                    </span>
                  </div>
                  <div className="record-description">{item.description}</div>
                  <div className="record-footer">
                    <span>{new Date(item.timestamp * 1000).toLocaleDateString()}</span>
                    <span>{item.creator.substring(0, 6)}...{item.creator.substring(38)}</span>
                    <span>{item.isVerified ? "✅ Verified" : "🔒 Encrypted"}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {selectedData && (
            <div className="panel-section detail-view">
              <h3>Record Details</h3>
              <div className="detail-content">
                <div className="detail-row">
                  <span>Name:</span>
                  <strong>{selectedData.name}</strong>
                </div>
                <div className="detail-row">
                  <span>Risk Score:</span>
                  <strong>{selectedData.riskScore}/10</strong>
                </div>
                <div className="detail-row">
                  <span>Encrypted Value:</span>
                  <strong>{selectedData.isVerified ? `${selectedData.decryptedValue} (Decrypted)` : "🔐 FHE Encrypted"}</strong>
                </div>
                <div className="detail-row">
                  <span>Creator:</span>
                  <strong>{selectedData.creator.substring(0, 6)}...{selectedData.creator.substring(38)}</strong>
                </div>
                <div className="detail-row">
                  <span>Created:</span>
                  <strong>{new Date(selectedData.timestamp * 1000).toLocaleString()}</strong>
                </div>
                <div className="detail-row">
                  <span>Description:</span>
                  <p>{selectedData.description}</p>
                </div>
                <div className="detail-actions">
                  {!selectedData.isVerified && (
                    <button 
                      onClick={() => handleDecryptClick(selectedData.id)}
                      className="decrypt-btn"
                      disabled={!isConnected}
                    >
                      🔓 Decrypt & Verify
                    </button>
                  )}
                  <button onClick={() => setSelectedData(null)} className="close-btn">Close</button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="right-panel">
          <div className="panel-section">
            <h3>User History</h3>
            <div className="history-list">
              {userHistory.length === 0 ? (
                <p>No recent actions</p>
              ) : userHistory.map((action, index) => (
                <div key={index} className="history-item">
                  {action}
                </div>
              ))}
            </div>
          </div>

          <div className="panel-section">
            <h3>Global Map</h3>
            <div className="map-container">
              <button onClick={() => setShowMap(!showMap)} className="map-toggle">
                {showMap ? "Hide Map" : "Show Map"}
              </button>
              {showMap && (
                <div className="map-visualization">
                  <div className="map-grid">
                    {Array.from({ length: 16 }).map((_, i) => (
                      <div key={i} className="map-cell">
                        {Math.random() > 0.7 && <div className="map-point"></div>}
                      </div>
                    ))}
                  </div>
                  <div className="map-legend">
                    <span className="legend-item"><div className="legend-dot"></div> Active Node</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="panel-section">
            <h3>FHE Status</h3>
            <div className="status-indicator">
              <div className={`status-dot ${isConnected ? "connected" : "disconnected"}`}></div>
              <span>{isConnected ? "FHE Ready" : "Disconnected"}</span>
            </div>
            <p className="status-text">
              {isConnected ? 
                "FHE encryption/decryption available" : 
                "Connect wallet for FHE operations"}
            </p>
          </div>
        </div>
      </div>

      {showCreateModal && (
        <div className="modal-overlay">
          <div className="create-modal">
            <div className="modal-header">
              <h2>New Compliance Record</h2>
              <button onClick={() => setShowCreateModal(false)} className="close-modal">&times;</button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label>Record Name</label>
                <input 
                  type="text" 
                  value={newData.name}
                  onChange={(e) => setNewData({...newData, name: e.target.value})}
                  placeholder="Enter record name..."
                />
              </div>
              <div className="form-group">
                <label>Risk Score (Integer)</label>
                <input 
                  type="number" 
                  min="0" 
                  max="10"
                  value={newData.riskScore}
                  onChange={(e) => setNewData({...newData, riskScore: e.target.value})}
                  placeholder="0-10"
                />
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea 
                  value={newData.description}
                  onChange={(e) => setNewData({...newData, description: e.target.value})}
                  placeholder="Enter description..."
                  rows={3}
                />
              </div>
              <div className="fhe-notice">
                <strong>🔐 FHE Encryption</strong>
                <p>Risk score will be encrypted on-chain using Zama FHE</p>
              </div>
            </div>
            <div className="modal-footer">
              <button onClick={() => setShowCreateModal(false)} className="cancel-btn">Cancel</button>
              <button 
                onClick={createData} 
                disabled={creatingData || !newData.name || !newData.riskScore}
                className="submit-btn"
              >
                {creatingData ? "Encrypting..." : "Create Record"}
              </button>
            </div>
          </div>
        </div>
      )}

      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className={`transaction-content ${transactionStatus.status}`}>
            <div className="transaction-icon">
              {transactionStatus.status === "pending" && "⏳"}
              {transactionStatus.status === "success" && "✅"}
              {transactionStatus.status === "error" && "❌"}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;