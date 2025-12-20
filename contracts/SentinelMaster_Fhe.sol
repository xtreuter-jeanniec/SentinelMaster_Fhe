pragma solidity ^0.8.24;

import { FHE, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract SentinelMaster_Fhe is ZamaEthereumConfig {
    
    struct ComplianceData {
        string name;                    
        euint32 encryptedValue;        
        uint256 publicValue1;          
        uint256 publicValue2;          
        string description;            
        address creator;               
        uint256 timestamp;             
        uint32 decryptedValue; 
        bool isVerified; 
    }
    

    mapping(string => ComplianceData) public complianceData;
    
    string[] public complianceIds;
    
    event ComplianceDataCreated(string indexed complianceId, address indexed creator);
    event DecryptionVerified(string indexed complianceId, uint32 decryptedValue);
    
    constructor() ZamaEthereumConfig() {
    }
    
    function createComplianceData(
        string calldata complianceId,
        string calldata name,
        externalEuint32 encryptedValue,
        bytes calldata inputProof,
        uint256 publicValue1,
        uint256 publicValue2,
        string calldata description
    ) external {
        require(bytes(complianceData[complianceId].name).length == 0, "Compliance data already exists");
        
        require(FHE.isInitialized(FHE.fromExternal(encryptedValue, inputProof)), "Invalid encrypted input");
        
        complianceData[complianceId] = ComplianceData({
            name: name,
            encryptedValue: FHE.fromExternal(encryptedValue, inputProof),
            publicValue1: publicValue1,
            publicValue2: publicValue2,
            description: description,
            creator: msg.sender,
            timestamp: block.timestamp,
            decryptedValue: 0,
            isVerified: false
        });
        
        FHE.allowThis(complianceData[complianceId].encryptedValue);
        
        FHE.makePubliclyDecryptable(complianceData[complianceId].encryptedValue);
        
        complianceIds.push(complianceId);
        
        emit ComplianceDataCreated(complianceId, msg.sender);
    }
    
    function verifyDecryption(
        string calldata complianceId, 
        bytes memory abiEncodedClearValue,
        bytes memory decryptionProof
    ) external {
        require(bytes(complianceData[complianceId].name).length > 0, "Compliance data does not exist");
        require(!complianceData[complianceId].isVerified, "Data already verified");
        
        bytes32[] memory cts = new bytes32[](1);
        cts[0] = FHE.toBytes32(complianceData[complianceId].encryptedValue);
        
        FHE.checkSignatures(cts, abiEncodedClearValue, decryptionProof);
        
        uint32 decodedValue = abi.decode(abiEncodedClearValue, (uint32));
        
        complianceData[complianceId].decryptedValue = decodedValue;
        complianceData[complianceId].isVerified = true;
        
        emit DecryptionVerified(complianceId, decodedValue);
    }
    
    function getEncryptedValue(string calldata complianceId) external view returns (euint32) {
        require(bytes(complianceData[complianceId].name).length > 0, "Compliance data does not exist");
        return complianceData[complianceId].encryptedValue;
    }
    
    function getComplianceData(string calldata complianceId) external view returns (
        string memory name,
        uint256 publicValue1,
        uint256 publicValue2,
        string memory description,
        address creator,
        uint256 timestamp,
        bool isVerified,
        uint32 decryptedValue
    ) {
        require(bytes(complianceData[complianceId].name).length > 0, "Compliance data does not exist");
        ComplianceData storage data = complianceData[complianceId];
        
        return (
            data.name,
            data.publicValue1,
            data.publicValue2,
            data.description,
            data.creator,
            data.timestamp,
            data.isVerified,
            data.decryptedValue
        );
    }
    
    function getAllComplianceIds() external view returns (string[] memory) {
        return complianceIds;
    }
    
    function isAvailable() public pure returns (bool) {
        return true;
    }
}