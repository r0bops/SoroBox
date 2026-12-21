#![no_std]

//! Synthetic local asset-control fixture modelling issuer trustlines,
//! authorization, mint limits and transfers for the Stellar Asset Contracts
//! collection. NOT the on-chain Stellar Asset Contract bytecode.

use soroban_sdk::{contract, contracterror, contractimpl, symbol_short, Address, Env, Map};

#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum AssetError {
    MissingTrustline = 1,
    Unauthorized = 2,
    LimitExceeded = 3,
    InvalidAmount = 4,
    InsufficientBalance = 5,
}

#[contract]
pub struct LocalAsset;

fn limits(env: &Env) -> Map<Address, i128> {
    env.storage().instance().get(&symbol_short!("lim")).unwrap_or(Map::new(env))
}
fn balances(env: &Env) -> Map<Address, i128> {
    env.storage().instance().get(&symbol_short!("bal")).unwrap_or(Map::new(env))
}
fn authorized_map(env: &Env) -> Map<Address, bool> {
    env.storage().instance().get(&symbol_short!("auth")).unwrap_or(Map::new(env))
}
fn issuer(env: &Env) -> Address {
    env.storage().instance().get(&symbol_short!("issuer")).unwrap()
}
fn is_authorized(env: &Env, holder: &Address) -> bool {
    authorized_map(env).get(holder.clone()).unwrap_or(false)
}
fn has_trustline(env: &Env, holder: &Address) -> bool {
    limits(env).get(holder.clone()).is_some()
}

#[contractimpl]
impl LocalAsset {
    pub fn initialize(env: Env, issuer_address: Address) {
        issuer_address.require_auth();
        env.storage().instance().set(&symbol_short!("issuer"), &issuer_address);
    }

    pub fn set_trustline(env: Env, holder: Address, limit: i128) -> Result<(), AssetError> {
        issuer(&env).require_auth();
        if limit <= 0 {
            return Err(AssetError::InvalidAmount);
        }
        let mut map = limits(&env);
        map.set(holder, limit);
        env.storage().instance().set(&symbol_short!("lim"), &map);
        Ok(())
    }

    pub fn set_authorized(env: Env, holder: Address, allowed: bool) -> Result<(), AssetError> {
        issuer(&env).require_auth();
        if !has_trustline(&env, &holder) {
            return Err(AssetError::MissingTrustline);
        }
        let mut map = authorized_map(&env);
        map.set(holder, allowed);
        env.storage().instance().set(&symbol_short!("auth"), &map);
        Ok(())
    }

    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), AssetError> {
        issuer(&env).require_auth();
        if amount <= 0 {
            return Err(AssetError::InvalidAmount);
        }
        if !has_trustline(&env, &to) {
            return Err(AssetError::MissingTrustline);
        }
        if !is_authorized(&env, &to) {
            return Err(AssetError::Unauthorized);
        }
        let mut bal = balances(&env);
        let next = bal.get(to.clone()).unwrap_or(0) + amount;
        if next > limits(&env).get(to.clone()).unwrap_or(0) {
            return Err(AssetError::LimitExceeded);
        }
        bal.set(to, next);
        env.storage().instance().set(&symbol_short!("bal"), &bal);
        Ok(())
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) -> Result<(), AssetError> {
        from.require_auth();
        if amount <= 0 {
            return Err(AssetError::InvalidAmount);
        }
        if !has_trustline(&env, &from) || !has_trustline(&env, &to) {
            return Err(AssetError::MissingTrustline);
        }
        if !is_authorized(&env, &from) || !is_authorized(&env, &to) {
            return Err(AssetError::Unauthorized);
        }
        let mut bal = balances(&env);
        let available = bal.get(from.clone()).unwrap_or(0);
        if available < amount {
            return Err(AssetError::InsufficientBalance);
        }
        let received = bal.get(to.clone()).unwrap_or(0);
        if received + amount > limits(&env).get(to.clone()).unwrap_or(0) {
            return Err(AssetError::LimitExceeded);
        }
        bal.set(from, available - amount);
        bal.set(to, received + amount);
        env.storage().instance().set(&symbol_short!("bal"), &bal);
        Ok(())
    }

    pub fn balance(env: Env, holder: Address) -> i128 {
        balances(&env).get(holder).unwrap_or(0)
    }

    pub fn trustline_limit(env: Env, holder: Address) -> i128 {
        limits(&env).get(holder).unwrap_or(0)
    }

    pub fn is_authorized_holder(env: Env, holder: Address) -> bool {
        is_authorized(&env, &holder)
    }
}
